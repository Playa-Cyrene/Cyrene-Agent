use std::io::IoSliceMut;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};

use calloop::channel::Sender;
use nix::cmsg_space;
use nix::sys::socket::{ControlMessageOwned, MsgFlags, recvmsg};
use tracing::debug;

use crate::protocol::{Control, DmabufFrameHeader};
use crate::stream::ControlState;

const MAX_HEADER_BYTES: usize = 64 * 1024;

#[derive(Debug)]
pub enum Incoming {
    Control(Control),
    Frame(DmabufFrameHeader, OwnedFd),
    Closed,
    Error(String),
}

/// Reads one frame header and one SCM_RIGHTS fd per SOCK_SEQPACKET message.
pub fn spawn_reader(fd: RawFd, sender: Sender<Incoming>) {
    std::thread::spawn(move || {
        let socket = unsafe { OwnedFd::from_raw_fd(fd) };
        let mut last_seq = None;
        let mut control_state = ControlState::default();
        loop {
            let mut bytes = vec![0u8; MAX_HEADER_BYTES];
            let mut iov = [IoSliceMut::new(&mut bytes)];
            let mut control = cmsg_space!([RawFd; 1]);
            let message = match recvmsg::<()>(
                socket.as_raw_fd(),
                &mut iov,
                Some(&mut control),
                MsgFlags::MSG_CMSG_CLOEXEC,
            ) {
                Ok(message) => message,
                Err(err) => {
                    let _ = sender.send(Incoming::Error(format!("recvmsg DMA-BUF: {err}")));
                    return;
                }
            };
            let mut received_fds = Vec::new();
            if let Ok(cmsgs) = message.cmsgs() {
                for cmsg in cmsgs {
                    if let ControlMessageOwned::ScmRights(raw_fds) = cmsg {
                        for raw_fd in raw_fds {
                            received_fds.push(unsafe { OwnedFd::from_raw_fd(raw_fd) });
                        }
                    }
                }
            }
            let flags = message.flags;
            let received_bytes = message.bytes;
            drop(iov);

            if flags.intersects(MsgFlags::MSG_CTRUNC | MsgFlags::MSG_TRUNC) {
                let _ = sender.send(Incoming::Error("DMA-BUF message was truncated".into()));
                return;
            }
            if received_bytes == 0 {
                let _ = sender.send(Incoming::Closed);
                return;
            }
            let value: serde_json::Value = match serde_json::from_slice(&bytes[..received_bytes]) {
                Ok(value) => value,
                Err(err) => {
                    let _ = sender.send(Incoming::Error(format!(
                        "invalid DMA-BUF channel message: {err}"
                    )));
                    return;
                }
            };
            if value.get("type").and_then(serde_json::Value::as_str) == Some("frame_dmabuf") {
                if !control_state.initialized() {
                    let _ = sender.send(Incoming::Error("DMA-BUF frame before init".into()));
                    return;
                }
                if received_fds.len() != 1 {
                    let _ = sender.send(Incoming::Error(format!(
                        "expected one DMA-BUF fd, received {}",
                        received_fds.len()
                    )));
                    return;
                }
                let header = match serde_json::from_value::<DmabufFrameHeader>(value) {
                    Ok(header) => header,
                    Err(err) => {
                        let _ = sender.send(Incoming::Error(format!(
                            "invalid DMA-BUF frame header: {err}"
                        )));
                        return;
                    }
                };
                if let Err(err) = header.validate() {
                    let _ = sender.send(Incoming::Error(err));
                    return;
                }
                if last_seq.is_some_and(|seq| header.seq <= seq) {
                    let _ = sender.send(Incoming::Error(
                        "DMA-BUF frame sequence out of order".into(),
                    ));
                    return;
                }
                last_seq = Some(header.seq);

                let fd = received_fds.pop().expect("one fd checked above");
                debug!("received DMA-BUF frame seq={}", header.seq);
                if sender.send(Incoming::Frame(header, fd)).is_err() {
                    return;
                }
            } else {
                if !received_fds.is_empty() {
                    let _ = sender.send(Incoming::Error(format!(
                        "control message unexpectedly carried {} fd(s)",
                        received_fds.len()
                    )));
                    return;
                }
                let control = match serde_json::from_value::<Control>(value) {
                    Ok(control) => control,
                    Err(err) => {
                        let _ = sender.send(Incoming::Error(format!(
                            "invalid ordered control message: {err}"
                        )));
                        return;
                    }
                };
                if let Err(err) = control_state.apply(&control) {
                    let _ = sender.send(Incoming::Error(err));
                    return;
                }
                if sender.send(Incoming::Control(control)).is_err() {
                    return;
                }
            }
        }
    });
}
