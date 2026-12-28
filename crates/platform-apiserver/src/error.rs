use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
#[derive(Debug)]
pub struct Error(pub StatusCode);
pub type Result<T> = std::result::Result<T, Error>;
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let code = self.0;
        let reason = match code {
            StatusCode::UNPROCESSABLE_ENTITY => "Invalid",
            StatusCode::INTERNAL_SERVER_ERROR => "InternalError",
            _ => code.canonical_reason().unwrap_or("Error"),
        };
        (code,Json(json!({"apiVersion":"v1","kind":"Status","status":"Failure","code":code.as_u16(),"reason":reason.replace(' ',""),"message":reason}))).into_response()
    }
}
impl From<kube::Error> for Error {
    fn from(e: kube::Error) -> Self {
        match e {
            kube::Error::Api(e) if matches!(e.code, 404 | 409 | 422) => {
                Self(StatusCode::from_u16(e.code).unwrap())
            }
            _ => Self(StatusCode::INTERNAL_SERVER_ERROR),
        }
    }
}
