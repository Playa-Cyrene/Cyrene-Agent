#include <node_api.h>

#include <cerrno>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <vector>

#include <fcntl.h>
#include <sys/socket.h>
#include <unistd.h>

namespace {

constexpr int kMaxFdsPerMessage = 4;
constexpr size_t kMaxHeaderBytes = 64 * 1024;

void throw_error(napi_env env, const char* operation) {
  char message[256];
  std::snprintf(message, sizeof(message), "%s: %s", operation, std::strerror(errno));
  const char* code = "ERR_SYSTEM";
  if (errno == EAGAIN || errno == EWOULDBLOCK) code = "EAGAIN";
  else if (errno == EBADF) code = "EBADF";
  else if (errno == EINTR) code = "EINTR";
  else if (errno == EMSGSIZE) code = "EMSGSIZE";
  else if (errno == ENOBUFS) code = "ENOBUFS";
  napi_throw_error(env, code, message);
}

bool get_int32(napi_env env, napi_value value, int32_t* output) {
  return napi_get_value_int32(env, value, output) == napi_ok;
}

bool close_on_failure(napi_env env, int first, int second = -1) {
  if (first >= 0) close(first);
  if (second >= 0) close(second);
  napi_throw_error(env, nullptr, "failed to allocate N-API result");
  return false;
}

napi_value create_socket_pair(napi_env env, napi_callback_info) {
  int fds[2] = {-1, -1};
#ifdef SOCK_CLOEXEC
  if (socketpair(AF_UNIX, SOCK_SEQPACKET | SOCK_CLOEXEC, 0, fds) != 0) {
#else
  if (socketpair(AF_UNIX, SOCK_SEQPACKET, 0, fds) != 0) {
#endif
    throw_error(env, "socketpair");
    return nullptr;
  }
#ifndef SOCK_CLOEXEC
  fcntl(fds[0], F_SETFD, FD_CLOEXEC);
  fcntl(fds[1], F_SETFD, FD_CLOEXEC);
#endif
  const int local_flags = fcntl(fds[0], F_GETFL, 0);
  if (local_flags < 0 || fcntl(fds[0], F_SETFL, local_flags | O_NONBLOCK) != 0) {
    close_on_failure(env, fds[0], fds[1]);
    return nullptr;
  }

  napi_value result = nullptr;
  napi_value local = nullptr;
  napi_value remote = nullptr;
  if (napi_create_object(env, &result) != napi_ok ||
      napi_create_int32(env, fds[0], &local) != napi_ok ||
      napi_create_int32(env, fds[1], &remote) != napi_ok ||
      napi_set_named_property(env, result, "localFd", local) != napi_ok ||
      napi_set_named_property(env, result, "remoteFd", remote) != napi_ok) {
    close_on_failure(env, fds[0], fds[1]);
    return nullptr;
  }
  return result;
}

napi_value send_fd(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok ||
      argc < 2 || argc > 3) {
    napi_throw_type_error(
        env, nullptr, "sendFd(socketFd, header[, fd]) requires two or three arguments");
    return nullptr;
  }

  int32_t socket_fd = -1;
  int32_t transferred_fd = -1;
  bool has_fd = argc == 3;
  napi_valuetype type = napi_undefined;
  void* bytes = nullptr;
  size_t byte_length = 0;
  if (!get_int32(env, args[0], &socket_fd) ||
      napi_typeof(env, args[1], &type) != napi_ok || type != napi_object ||
      napi_get_buffer_info(env, args[1], &bytes, &byte_length) != napi_ok ||
      (has_fd && !get_int32(env, args[2], &transferred_fd))) {
    napi_throw_type_error(env, nullptr, "sendFd received invalid arguments");
    return nullptr;
  }
  if (has_fd && transferred_fd < 0) {
    napi_throw_range_error(env, nullptr, "fd must be non-negative");
    return nullptr;
  }
  if (byte_length == 0 || byte_length > kMaxHeaderBytes) {
    napi_throw_range_error(env, nullptr, "header length must be between 1 and 65536 bytes");
    return nullptr;
  }

  std::vector<char> control(has_fd ? CMSG_SPACE(sizeof(int32_t)) : 0);
  iovec data{bytes, byte_length};
  msghdr message{};
  message.msg_iov = &data;
  message.msg_iovlen = 1;
  if (has_fd) {
    message.msg_control = control.data();
    message.msg_controllen = control.size();
    cmsghdr* header = CMSG_FIRSTHDR(&message);
    header->cmsg_level = SOL_SOCKET;
    header->cmsg_type = SCM_RIGHTS;
    header->cmsg_len = CMSG_LEN(sizeof(int32_t));
    std::memcpy(CMSG_DATA(header), &transferred_fd, sizeof(int32_t));
  }

  ssize_t written;
  do {
    written = sendmsg(socket_fd, &message, MSG_NOSIGNAL);
  } while (written < 0 && errno == EINTR);
  if (written < 0) {
    throw_error(env, "sendmsg");
    return nullptr;
  }
  if (static_cast<size_t>(written) != byte_length) {
    napi_throw_error(env, nullptr, "sendmsg wrote a truncated SOCK_SEQPACKET message");
    return nullptr;
  }

  napi_value result = nullptr;
  if (napi_create_int64(env, written, &result) != napi_ok) return nullptr;
  return result;
}

napi_value receive_fd(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 1) {
    napi_throw_type_error(env, nullptr, "receiveFd(socketFd[, maxHeaderBytes]) requires arguments");
    return nullptr;
  }

  int32_t socket_fd = -1;
  int32_t requested = static_cast<int32_t>(kMaxHeaderBytes);
  if (!get_int32(env, args[0], &socket_fd) ||
      (argc == 2 && !get_int32(env, args[1], &requested)) ||
      requested <= 0 || static_cast<size_t>(requested) > kMaxHeaderBytes) {
    napi_throw_type_error(env, nullptr, "receiveFd received invalid arguments");
    return nullptr;
  }

  std::vector<uint8_t> bytes(static_cast<size_t>(requested));
  std::vector<char> control(CMSG_SPACE(sizeof(int32_t) * kMaxFdsPerMessage));
  iovec data{bytes.data(), bytes.size()};
  msghdr message{};
  message.msg_iov = &data;
  message.msg_iovlen = 1;
  message.msg_control = control.data();
  message.msg_controllen = control.size();

  ssize_t received;
  do {
    received = recvmsg(socket_fd, &message, MSG_CMSG_CLOEXEC);
  } while (received < 0 && errno == EINTR);
  if (received < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
    napi_value null_value = nullptr;
    napi_get_null(env, &null_value);
    return null_value;
  }
  if (received < 0) {
    throw_error(env, "recvmsg");
    return nullptr;
  }

  std::vector<int32_t> fds;
  for (cmsghdr* header = CMSG_FIRSTHDR(&message); header != nullptr;
       header = CMSG_NXTHDR(&message, header)) {
    if (header->cmsg_level != SOL_SOCKET || header->cmsg_type != SCM_RIGHTS) continue;
    if (header->cmsg_len < CMSG_LEN(0)) continue;
    const size_t count = (header->cmsg_len - CMSG_LEN(0)) / sizeof(int32_t);
    const auto* values = reinterpret_cast<const int32_t*>(CMSG_DATA(header));
    for (size_t index = 0; index < count; index++) fds.push_back(values[index]);
  }
  if ((message.msg_flags & MSG_CTRUNC) != 0 || fds.size() > kMaxFdsPerMessage) {
    for (int32_t fd : fds) close(fd);
    errno = EMSGSIZE;
    throw_error(env, "recvmsg ancillary data");
    return nullptr;
  }

  napi_value result = nullptr;
  napi_value header_buffer = nullptr;
  napi_value fd_array = nullptr;
  if (napi_create_object(env, &result) != napi_ok ||
      napi_create_buffer_copy(env, static_cast<size_t>(received), bytes.data(), nullptr, &header_buffer) != napi_ok ||
      napi_create_array_with_length(env, fds.size(), &fd_array) != napi_ok) {
    for (int32_t fd : fds) close(fd);
    napi_throw_error(env, nullptr, "failed to allocate receive result");
    return nullptr;
  }
  for (size_t index = 0; index < fds.size(); index++) {
    napi_value fd_value = nullptr;
    if (napi_create_int32(env, fds[index], &fd_value) != napi_ok ||
        napi_set_element(env, fd_array, index, fd_value) != napi_ok) {
      for (; index < fds.size(); index++) close(fds[index]);
      napi_throw_error(env, nullptr, "failed to allocate fd array");
      return nullptr;
    }
  }
  if (napi_set_named_property(env, result, "header", header_buffer) != napi_ok ||
      napi_set_named_property(env, result, "fds", fd_array) != napi_ok) {
    for (int32_t fd : fds) close(fd);
    napi_throw_error(env, nullptr, "failed to allocate receive result");
    return nullptr;
  }
  return result;
}

napi_value initialize(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"createSocketPair", nullptr, create_socket_pair, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"sendFd", nullptr, send_fd, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"receiveFd", nullptr, receive_fd, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  if (napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties) != napi_ok) {
    napi_throw_error(env, nullptr, "failed to define fd bridge exports");
    return nullptr;
  }
  return exports;
}

}  // namespace

NAPI_MODULE_INIT() { return initialize(env, exports); }
