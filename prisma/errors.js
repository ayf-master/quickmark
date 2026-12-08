/** 带 HTTP 状态码的业务错误: 路由层按 statusCode 决定返回码, 其余错误一律 500 */
function badRequest(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

module.exports = { badRequest };
