//! Ironfront v2 server entry point. All state and routes live in library modules.
#[tokio::main]
async fn main() {
    ironfront_server::app::run().await;
}
