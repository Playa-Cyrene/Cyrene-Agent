import { defaultHttpInstance, type HttpInstance, type HttpRequestOptions } from "@larksuiteoapi/node-sdk";

/** SDK 的分块发送、上传后发送和鉴权刷新共用同一连接的请求边界。 */
export function createCancellableLarkHttp(signal: AbortSignal): HttpInstance {
  const request: HttpInstance["request"] = async <T, R = T, D = unknown>(options: HttpRequestOptions<D>): Promise<R> => {
    signal.throwIfAborted();
    // 飞书 SDK 的响应拦截器按 HttpInstance 的 R 返回正文，Axios 默认类型仍描述原始响应。
    return defaultHttpInstance.request<T, R, D>({ ...options, signal }) as Promise<R>;
  };
  return {
    request,
    get: (url, options) => request({ ...options, url, method: "GET" }),
    delete: (url, options) => request({ ...options, url, method: "DELETE" }),
    head: (url, options) => request({ ...options, url, method: "HEAD" }),
    options: (url, options) => request({ ...options, url, method: "OPTIONS" }),
    post: (url, data, options) => request({ ...options, url, data, method: "POST" }),
    put: (url, data, options) => request({ ...options, url, data, method: "PUT" }),
    patch: (url, data, options) => request({ ...options, url, data, method: "PATCH" }),
  };
}
