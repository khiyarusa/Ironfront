// AI-vs-AI balance simulation harness: runs full-world seasons headlessly and reports tier win rates.
use ironfront_server::engine::run_balance_sim;
use ironfront_server::world::{resolve_world_dir, World};

fn main() {
    let world = World::load_from(&resolve_world_dir()).expect("load world data");
    let args: Vec<String> = std::env::args().collect();
    let seasons = args.get(1).and_then(|s| s.parse::<u32>().ok()).unwrap_or(2);
    let ticks = args.get(2).and_then(|s| s.parse::<u32>().ok()).unwrap_or(40);
    let seed = args.get(3).and_then(|s| s.parse::<u64>().ok()).unwrap_or(20261231);
    let report = run_balance_sim(&world, seasons, ticks, seed);
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
}
