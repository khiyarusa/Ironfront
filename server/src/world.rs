// World data model + graph index for Ironfront's authoritative server.
// Reads the full-world Natural Earth pipeline output in client/static/world.
use serde::{Deserialize, Serialize};
use std::collections::{BinaryHeap, HashMap};
use std::cmp::Ordering;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct ResourceMeta {
    #[serde(default)] pub oil: f64,
    #[serde(default)] pub gas: f64,
    #[serde(default)] pub food: f64,
    #[serde(default)] pub minerals: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct CountryMeta {
    pub id: String,
    pub name: String,
    pub fa: String,
    #[serde(default, rename = "iso2")] pub iso2: String,
    #[serde(default)] pub continent: String,
    #[serde(default)] pub subregion: String,
    #[serde(default)] pub economy: String,
    #[serde(default)] pub income: String,
    #[serde(default, rename = "type")] pub ctype: String,
    #[serde(default)] pub sovereign: String,
    #[serde(default)] pub pop: f64,
    #[serde(default)] pub gdp: f64,
    #[serde(default)] pub area: f64,
    #[serde(default)] pub lat: f64,
    #[serde(default)] pub lon: f64,
    #[serde(default)] pub capital: Option<usize>,
    #[serde(default)] pub color: String,
    #[serde(default)] pub military: i64,
    #[serde(default)] pub tier: i64,
    #[serde(default)] pub disputed: bool,
    #[serde(default)] pub res: ResourceMeta,
    #[serde(default, rename = "provinceCount")] pub province_count: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct ProvinceMeta {
    pub c: usize,
    pub name: String,
    pub fa: String,
    #[serde(default, rename = "type")] pub ptype: String,
    #[serde(default)] pub lat: f64,
    #[serde(default)] pub lon: f64,
    #[serde(default)] pub area: f64,
    #[serde(default)] pub pop: f64,
    #[serde(default)] pub gdp: f64,
    #[serde(default)] pub industry: f64,
    #[serde(default)] pub terrain: String,
    #[serde(default)] pub port: i64,
    #[serde(default)] pub air: i64,
    #[serde(default)] pub cap: bool,
    #[serde(default)] pub disputed: bool,
    #[serde(default)] pub res: ResourceMeta,
    #[serde(default)] pub infra: f64,
    #[serde(default)] pub defense: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct MetaFile {
    #[serde(default)] pub version: String,
    #[serde(default)] pub generated: String,
    #[serde(default)] pub countries: Vec<CountryMeta>,
    #[serde(default)] pub provinces: Vec<ProvinceMeta>,
    #[serde(default)] pub counts: HashMap<String, usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct GraphFile {
    #[serde(default)] pub land: Vec<[f64; 3]>,
    #[serde(default)] pub road: Vec<[f64; 3]>,
    #[serde(default)] pub rail: Vec<[f64; 3]>,
    #[serde(default)] pub air: Vec<[f64; 3]>,
    #[serde(default)] pub sea_edges: Vec<[f64; 3]>,
    #[serde(default, rename = "seaEdges")] pub sea_edges_camel: Vec<[f64; 3]>,
    #[serde(default, rename = "portZones")] pub port_zones: Vec<[f64; 2]>,
    #[serde(default, rename = "countryAdj")] pub country_adj: Vec<[f64; 2]>,
    #[serde(default)] pub straits: Vec<Strait>,
    #[serde(default)] pub hubs: Vec<usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct Strait {
    pub id: String,
    pub name: String,
    #[serde(default)] pub fa: String,
    #[serde(default)] pub lat: f64,
    #[serde(default)] pub lon: f64,
    #[serde(default)] pub zones: Vec<usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct PointsFile {
    #[serde(default)] pub cities: Vec<CityPoint>,
    #[serde(default)] pub ports: Vec<PortPoint>,
    #[serde(default)] pub airports: Vec<AirportPoint>,
    #[serde(default)] pub curated: Vec<CuratedPoint>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct CityPoint {
    pub n: String,
    #[serde(default)] pub fa: String,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)] pub pop: f64,
    #[serde(default)] pub cap: bool,
    #[serde(default)] pub c: usize,
    #[serde(default)] pub p: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct PortPoint {
    #[serde(default)] pub n: String,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)] pub p: usize,
    #[serde(default)] pub z: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct AirportPoint {
    #[serde(default)] pub n: String,
    #[serde(default)] pub fa: String,
    #[serde(default)] pub code: String,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)] pub p: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct CuratedPoint {
    pub cat: String,
    pub name: String,
    #[serde(default)] pub fa: String,
    pub lat: f64,
    pub lon: f64,
    #[serde(default)] pub pid: usize,
    #[serde(default)] pub c: usize,
}

#[derive(Debug, Clone)]
pub struct World {
    pub meta: MetaFile,
    pub graph: GraphFile,
    pub points: PointsFile,
    pub country_by_code: HashMap<String, usize>,
    pub country_by_province: Vec<usize>,
    pub provinces_by_country: Vec<Vec<usize>>,
    pub country_adj: Vec<Vec<usize>>,
    /// province/province adjacency for each movement graph
    pub land_adj: Vec<Vec<(usize, f64)>>,
    pub road_adj: Vec<Vec<(usize, f64)>>,
    pub rail_adj: Vec<Vec<(usize, f64)>>,
    pub air_adj: Vec<Vec<(usize, f64)>>,
    /// sea zones indexed 0..nsea, edges weighted km
    pub sea_adj: Vec<Vec<(usize, f64)>>,
    pub sea_names: Vec<String>,
    /// province -> sea zone ids (from ports)
    pub port_zones: Vec<Vec<usize>>,
    /// sea zone -> port province ids
    pub zone_ports: Vec<Vec<usize>>,
    /// geographic straight-line fallback for air (only used after graph path check? No: graph is truth)
    pub haversine_km: fn((f64, f64), (f64, f64)) -> f64,
}

pub fn haversine(a: (f64, f64), b: (f64, f64)) -> f64 {
    let r = 6371.0_f64;
    let dlat = (b.1 - a.1).to_radians();
    let dlon = (b.0 - a.0).to_radians();
    let la1 = a.1.to_radians();
    let la2 = b.1.to_radians();
    let h = (dlat / 2.0).sin().powi(2) + la1.cos() * la2.cos() * (dlon / 2.0).sin().powi(2);
    2.0 * r * h.sqrt().asin()
}

fn resolve_dir(env_key: &str, candidates: &[&str]) -> PathBuf {
    if let Ok(v) = std::env::var(env_key) {
        return PathBuf::from(v);
    }
    for c in candidates {
        let p = PathBuf::from(c);
        if p.exists() { return p; }
    }
    PathBuf::from(candidates[0])
}

pub fn resolve_world_dir() -> PathBuf {
    resolve_dir("IRONFRONT_WORLD_DIR", &[
        "client/static/world",
        "../client/static/world",
        "/root/Ironfront/client/static/world",
    ])
}

impl World {
    pub fn load_from(dir: &Path) -> Result<Self, String> {
        let read = |name: &str| -> Result<String, String> {
            std::fs::read_to_string(dir.join(name)).map_err(|e| format!("read {name}: {e}"))
        };
        let meta: MetaFile = serde_json::from_str(&read("meta.json")?).map_err(|e| format!("meta: {e}"))?;
        let mut graph: GraphFile = serde_json::from_str(&read("graph.json")?).map_err(|e| format!("graph: {e}"))?;
        if graph.sea_edges.is_empty() && !graph.sea_edges_camel.is_empty() {
            graph.sea_edges = graph.sea_edges_camel.clone();
        }
        let points: PointsFile = serde_json::from_str(&read("points.json")?).map_err(|e| format!("points: {e}"))?;
        let nprov = meta.provinces.len();
        let nsea = graph.sea_edges.iter().map(|e| e[0].max(e[1]) as usize + 1).max().unwrap_or(0)
            .max(graph.port_zones.iter().map(|e| e[1] as usize + 1).max().unwrap_or(0))
            .max(graph.straits.iter().flat_map(|s| s.zones.iter().copied()).max().unwrap_or(0) + 1);
        let mut country_by_code = HashMap::new();
        let mut provinces_by_country = vec![Vec::new(); meta.countries.len()];
        for (i, c) in meta.countries.iter().enumerate() {
            country_by_code.insert(c.id.clone(), i);
        }
        let mut country_by_province = vec![0usize; nprov];
        for (pid, p) in meta.provinces.iter().enumerate() {
            country_by_province[pid] = p.c;
            if p.c < provinces_by_country.len() { provinces_by_country[p.c].push(pid); }
        }
        let mut road_adj = vec![Vec::new(); nprov];
        let mut rail_adj = vec![Vec::new(); nprov];
        let mut air_adj = vec![Vec::new(); nprov];
        let mut land_adj = vec![Vec::new(); nprov];
        let fill = |edges: &[[f64; 3]], adj: &mut Vec<Vec<(usize, f64)>>| {
            for e in edges {
                let a = e[0] as usize;
                let b = e[1] as usize;
                let w = if e[2] > 0.0 { e[2] } else { 1.0 };
                if a < adj.len() && b < adj.len() && a != b {
                    adj[a].push((b, w));
                    adj[b].push((a, w));
                }
            }
        };
        fill(&graph.land, &mut land_adj);
        fill(&graph.road, &mut road_adj);
        fill(&graph.rail, &mut rail_adj);
        fill(&graph.air, &mut air_adj);
        let mut sea_adj = vec![Vec::new(); nsea];
        for e in &graph.sea_edges {
            let a = e[0] as usize;
            let b = e[1] as usize;
            let w = if e[2] > 0.0 { e[2] } else { 1.0 };
            if a < nsea && b < nsea && a != b {
                sea_adj[a].push((b, w));
                sea_adj[b].push((a, w));
            }
        }
        let mut port_zones = vec![Vec::new(); nprov];
        let mut zone_ports = vec![Vec::new(); nsea];
        for e in &graph.port_zones {
            let p = e[0] as usize;
            let z = e[1] as usize;
            if p < nprov && z < nsea && !port_zones[p].contains(&z) {
                port_zones[p].push(z);
                zone_ports[z].push(p);
            }
        }
        // Any province marked as having a port but missing portZones gets nearest sea zone index 0 fallback? No:
        // keep data faithful; movement only over known portZones.
        let mut country_adj = vec![Vec::new(); meta.countries.len()];
        for e in &graph.country_adj {
            let a = e[0] as usize;
            let b = e[1] as usize;
            if a < country_adj.len() && b < country_adj.len() {
                country_adj[a].push(b);
                country_adj[b].push(a);
            }
        }
        let sea_names = vec![format!("sea-zone"); nsea];
        Ok(World {
            meta, graph, points, country_by_code, country_by_province, provinces_by_country,
            country_adj, land_adj, road_adj, rail_adj, air_adj, sea_adj, sea_names, port_zones, zone_ports,
            haversine_km: haversine,
        })
    }

    pub fn province_count(&self) -> usize { self.meta.provinces.len() }
    pub fn country_count(&self) -> usize { self.meta.countries.len() }

    pub fn country_provinces(&self, cid: usize) -> &[usize] { &self.provinces_by_country[cid] }

    pub fn capital_of(&self, cid: usize) -> Option<usize> {
        self.meta.countries.get(cid).and_then(|c| c.capital)
    }

    pub fn province_km(&self, a: usize, b: usize) -> f64 {
        let pa = &self.meta.provinces[a];
        let pb = &self.meta.provinces[b];
        haversine((pa.lon, pa.lat), (pb.lon, pb.lat)).max(1.0)
    }

    /// Path over road+sea ferry graph for land units, air graph for air units.
    /// Returns province node path (sea zone nodes collapsed into port-to-port hops) and total km.
    pub fn find_path(&self, air: bool, from: usize, to: usize) -> Option<(Vec<usize>, f64)> {
        if from >= self.province_count() || to >= self.province_count() { return None; }
        if from == to { return Some((vec![from], 0.0)); }
        if air {
            return self.dijkstra_air(from, to);
        }
        // combined graph: provinces 0..P, sea zones P..P+S
        let p_count = self.province_count();
        let s_count = self.sea_adj.len();
        let total = p_count + s_count;
        let mut dist = vec![f64::INFINITY; total];
        let mut prev = vec![usize::MAX; total];
        let mut heap2: BinaryHeap<(std::cmp::Reverse<u64>, usize)> = BinaryHeap::new();
        dist[from] = 0.0;
        heap2.push((std::cmp::Reverse(0), from));
        while let Some((std::cmp::Reverse(dkey), u)) = heap2.pop() {
            let du = (dkey as f64) / 1000.0;
            if du > dist[u] + 1e-6 { continue; }
            if u == to { break; }
            let mut relax = |v: usize, w: f64, dist: &mut Vec<f64>, prev: &mut Vec<usize>, heap2: &mut BinaryHeap<(std::cmp::Reverse<u64>, usize)>| {
                let nd = dist[u] + w;
                if nd + 1e-9 < dist[v] {
                    dist[v] = nd;
                    prev[v] = u;
                    heap2.push((std::cmp::Reverse((nd * 1000.0) as u64), v));
                }
            };
            if u < p_count {
                for &(v, w) in &self.road_adj[u] { relax(v, w, &mut dist, &mut prev, &mut heap2); }
                for &z in &self.port_zones[u] {
                    let zn = p_count + z;
                    if zn < total { relax(zn, 120.0, &mut dist, &mut prev, &mut heap2); }
                }
            } else {
                let z = u - p_count;
                if let Some(adj) = self.sea_adj.get(z) {
                    for &(v, w) in adj {
                        let zn = p_count + v;
                        if zn < total { relax(zn, w, &mut dist, &mut prev, &mut heap2); }
                    }
                }
                // alight at port provinces of this zone
                if let Some(ports) = self.zone_ports.get(z) {
                    for &p in ports {
                        relax(p, 120.0, &mut dist, &mut prev, &mut heap2);
                    }
                }
            }
        }
        if !dist[to].is_finite() { return None; }
        let mut raw = Vec::new();
        let mut cur = to;
        let mut guard = 0;
        while cur != usize::MAX {
            raw.push(cur);
            if cur == from { break; }
            cur = prev[cur];
            guard += 1;
            if guard > total + 5 { return None; }
        }
        if *raw.last()? != from { return None; }
        raw.reverse();
        let mut prov_path = Vec::new();
        for n in raw {
            if n < p_count {
                if prov_path.last().copied() != Some(n) { prov_path.push(n); }
            }
        }
        Some((prov_path, dist[to]))
    }

    fn dijkstra_air(&self, from: usize, to: usize) -> Option<(Vec<usize>, f64)> {
        let n = self.province_count();
        let mut dist = vec![f64::INFINITY; n];
        let mut prev = vec![usize::MAX; n];
        let mut heap: BinaryHeap<(std::cmp::Reverse<u64>, usize)> = BinaryHeap::new();
        dist[from] = 0.0;
        heap.push((std::cmp::Reverse(0), from));
        while let Some((std::cmp::Reverse(dk), u)) = heap.pop() {
            let du = dk as f64 / 1000.0;
            if du > dist[u] + 1e-6 { continue; }
            if u == to { break; }
            for &(v, w) in &self.air_adj[u] {
                let nd = dist[u] + w;
                if nd + 1e-9 < dist[v] {
                    dist[v] = nd;
                    prev[v] = u;
                    heap.push((std::cmp::Reverse((nd * 1000.0) as u64), v));
                }
            }
        }
        if !dist[to].is_finite() { return None; }
        let mut path = Vec::new();
        let mut cur = to;
        let mut guard = 0;
        while cur != usize::MAX {
            path.push(cur);
            if cur == from { break; }
            cur = prev[cur];
            guard += 1;
            if guard > n + 5 { return None; }
        }
        if *path.last()? != from { return None; }
        path.reverse();
        Some((path, dist[to]))
    }
}
