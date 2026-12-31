// Ironfront offline world data pipeline (Rust).
// Reads pinned Natural Earth 10m GeoJSON and emits compact, versioned, checksummed
// web tiles/graphs into client/static/world. See data/PROVENANCE.md and data/BORDERS.md.
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::PathBuf;

type Pt = (f64, f64);

fn read_geo(dir: &str, name: &str) -> Vec<Value> {
    let path = PathBuf::from(dir).join(format!("{name}.geojson"));
    let raw = fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {:?}: {e}", path));
    let v: Value = serde_json::from_str(&raw).expect("geojson json");
    v["features"].as_array().expect("features").clone()
}

fn ring_area(ring: &[Pt]) -> f64 {
    let mut a = 0.0;
    let n = ring.len();
    if n < 3 { return 0.0; }
    let lat = ring.iter().map(|p| p.1).sum::<f64>() / n as f64;
    let k = lat.to_radians().cos().max(0.05);
    for i in 0..n {
        let (x1, y1) = ring[i];
        let (x2, y2) = ring[(i + 1) % n];
        a += x1 * y2 - x2 * y1;
    }
    (a.abs() * 0.5) * k * 111.32 * 111.32 // km^2 approx
}

fn extract_rings(geom: &Value) -> Vec<Vec<Pt>> {
    let mut out = Vec::new();
    match geom["type"].as_str().unwrap_or("") {
        "Polygon" => {
            if let Some(arr) = geom["coordinates"].as_array() {
                if let Some(r) = arr.first().and_then(|r| r.as_array()) {
                    out.push(parse_ring(r));
                }
            }
        }
        "MultiPolygon" => {
            if let Some(polys) = geom["coordinates"].as_array() {
                for poly in polys {
                    if let Some(r) = poly.as_array().and_then(|p| p.first()).and_then(|r| r.as_array()) {
                        out.push(parse_ring(r));
                    }
                }
            }
        }
        _ => {}
    }
    out
}

fn parse_ring(arr: &[Value]) -> Vec<Pt> {
    arr.iter().filter_map(|p| {
        let a = p.as_array()?;
        if a.len() >= 2 { Some((a[0].as_f64()?, a[1].as_f64()?)) } else { None }
    }).collect()
}

fn extract_lines(geom: &Value) -> Vec<Vec<Pt>> {
    let mut out = Vec::new();
    match geom["type"].as_str().unwrap_or("") {
        "LineString" => {
            if let Some(a) = geom["coordinates"].as_array() {
                out.push(parse_ring(a));
            }
        }
        "MultiLineString" => {
            if let Some(ls) = geom["coordinates"].as_array() {
                for l in ls {
                    if let Some(a) = l.as_array() { out.push(parse_ring(a)); }
                }
            }
        }
        _ => {}
    }
    out
}

fn perp_dist(p: Pt, a: Pt, b: Pt) -> f64 {
    let dx = b.0 - a.0;
    let dy = b.1 - a.1;
    if dx == 0.0 && dy == 0.0 { return ((p.0 - a.0).powi(2) + (p.1 - a.1).powi(2)).sqrt(); }
    let t = (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
    let px = a.0 + t * dx;
    let py = a.1 + t * dy;
    ((p.0 - px).powi(2) + (p.1 - py).powi(2)).sqrt()
}

fn dp_simplify(pts: &[Pt], tol: f64) -> Vec<Pt> {
    if pts.len() <= 2 { return pts.to_vec(); }
    let mut keep = vec![false; pts.len()];
    keep[0] = true;
    keep[pts.len() - 1] = true;
    let mut stack = vec![(0usize, pts.len() - 1)];
    while let Some((s, e)) = stack.pop() {
        let mut idx = None;
        let mut maxd = 0.0f64;
        for i in (s + 1)..e {
            let d = perp_dist(pts[i], pts[s], pts[e]);
            if d > maxd { maxd = d; idx = Some(i); }
        }
        if maxd > tol {
            if let Some(i) = idx {
                keep[i] = true;
                stack.push((s, i));
                stack.push((i, e));
            }
        }
    }
    pts.iter().enumerate().filter_map(|(i, p)| if keep[i] { Some(*p) } else { None }).collect()
}

fn simplify_closed_ring(pts: &[Pt], tol: f64) -> Vec<Pt> {
    let mut open: &[Pt] = pts;
    if pts.len() > 3 {
        let (a, b) = (pts[0], pts[pts.len() - 1]);
        if (a.0 - b.0).abs() < 1e-9 && (a.1 - b.1).abs() < 1e-9 {
            open = &pts[..pts.len() - 1];
        }
    }
    if open.len() <= 3 { return open.to_vec(); }
    // A closed ring has identical endpoints; split it into two open arcs at the farthest vertex
    // before Douglas-Peucker so the whole outline is preserved instead of collapsing to one chord.
    let mut k = 1usize;
    let mut maxd = -1.0f64;
    for (i, p) in open.iter().enumerate().skip(1) {
        let d = (p.0 - open[0].0).powi(2) + (p.1 - open[0].1).powi(2);
        if d > maxd { maxd = d; k = i; }
    }
    if k == 0 || k + 1 >= open.len() { return open.to_vec(); }
    let a = dp_simplify(&open[..=k], tol);
    let b = dp_simplify(&open[k..], tol);
    let mut out = a;
    if b.len() > 1 { out.extend_from_slice(&b[1..]); }
    if let Some(first) = out.first().copied() { out.push(first); }
    out
}

fn quantize_ring(ring: &[Pt], decimals: i32) -> Option<Vec<Pt>> {
    if ring.len() < 4 { return None; }
    let k = 10f64.powi(decimals);
    let mut out: Vec<Pt> = ring.iter().map(|(x, y)| {
        ((x * k).round() / k, (y * k).round() / k)
    }).collect();
    out.dedup_by(|a, b| (a.0 - b.0).abs() < 1e-9 && (a.1 - b.1).abs() < 1e-9);
    if out.len() < 4 { return None; }
    if let (Some(a), Some(b)) = (out.first(), out.last()) {
        if (a.0 - b.0).abs() > 1e-9 || (a.1 - b.1).abs() > 1e-9 { out.push(*a); }
    }
    if out.len() < 4 || ring_area(&out) <= 1e-9 { None } else { Some(out) }
}

fn simplify_ring_prec(ring: &[Pt], tol: f64, decimals: i32) -> Option<Vec<Pt>> {
    if ring.len() < 4 { return None; }
    let mut r = ring.to_vec();
    // ensure closed
    if let (Some(a), Some(b)) = (r.first(), r.last()) {
        if (a.0 - b.0).abs() > 1e-9 || (a.1 - b.1).abs() > 1e-9 { r.push(*a); }
    }
    let s = simplify_closed_ring(&r, tol);
    if s.len() < 4 { return None; }
    quantize_ring(&s, decimals)
}

fn simplify_ring(ring: &[Pt], tol: f64) -> Option<Vec<Pt>> {
    // Standard tiles stay at 2-decimal precision to keep the weak-phone payload small.
    simplify_ring_prec(ring, tol, 2)
}

fn simplify_ring_tiered(ring: &[Pt], tol: f64) -> Option<Vec<Pt>> {
    // Tiny provinces can collapse at 2 decimals or when the tolerance exceeds their size;
    // retry with extra precision and tighter tolerance so every land polygon keeps its real shape.
    let raw_area = ring_area(ring).abs();
    let mut best: Option<(f64, Vec<Pt>)> = None;
    for (factor, decimals) in [(1.0, 2), (0.5, 2), (0.25, 3), (0.1, 3), (0.05, 4), (0.02, 4)] {
        if let Some(s) = simplify_ring_prec(ring, tol * factor, decimals) {
            if s.len() < 4 { continue; }
            let a = ring_area(&s).abs();
            if raw_area <= 1e-9 || a >= raw_area * 0.22 {
                return Some(s);
            }
            let err = (a - raw_area).abs();
            if best.as_ref().map(|(be, _)| err < *be).unwrap_or(true) {
                best = Some((err, s));
            }
        }
    }
    if let Some((_, s)) = best { return Some(s); }
    quantize_ring(ring, 4)
}

fn flat_ring(ring: &[Pt]) -> Vec<Value> {
    let mut out = Vec::with_capacity(ring.len() * 2);
    for (x, y) in ring {
        out.push(json!(x));
        out.push(json!(y));
    }
    out
}

fn centroid_of(rings: &[Vec<Pt>]) -> (f64, f64) {
    // area-weighted centroid of largest ring
    let mut best: Option<(&Vec<Pt>, f64)> = None;
    for r in rings {
        let a = ring_area(r);
        if best.map(|(_, ba)| a > ba).unwrap_or(true) { best = Some((r, a)); }
    }
    if let Some((r, _)) = best {
        let mut cx = 0.0;
        let mut cy = 0.0;
        let mut a = 0.0;
        let n = r.len();
        for i in 0..n {
            let (x1, y1) = r[i];
            let (x2, y2) = r[(i + 1) % n];
            let cross = x1 * y2 - x2 * y1;
            a += cross;
            cx += (x1 + x2) * cross;
            cy += (y1 + y2) * cross;
        }
        if a.abs() > 1e-12 { return (cx / (3.0 * a), cy / (3.0 * a)); }
        return (r[0].0, r[0].1);
    }
    (0.0, 0.0)
}

fn haversine(a: (f64, f64), b: (f64, f64)) -> f64 {
    let r = 6371.0;
    let dlat = (b.1 - a.1).to_radians();
    let dlon = (b.0 - a.0).to_radians();
    let la1 = a.1.to_radians();
    let la2 = b.1.to_radians();
    let h = (dlat / 2.0).sin().powi(2) + la1.cos() * la2.cos() * (dlon / 2.0).sin().powi(2);
    2.0 * r * h.sqrt().asin()
}

fn point_in_ring(x: f64, y: f64, ring: &[Pt]) -> bool {
    let mut inside = false;
    let n = ring.len();
    if n < 3 { return false; }
    let mut j = n - 1;
    for i in 0..n {
        let (xi, yi) = ring[i];
        let (xj, yj) = ring[j];
        if ((yi > y) != (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi + 1e-15) + xi) {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn point_in_rings(x: f64, y: f64, rings: &[Vec<Pt>]) -> bool {
    rings.iter().any(|r| point_in_ring(x, y, r))
}

/// Returns a label/center point guaranteed to lie inside the province's largest rendered land ring.
/// Natural Earth's published label latitude/longitude is often offshore; this recomputes an interior
/// point from the actual land polygon instead.
fn interior_point_checked(rings: &[Vec<Pt>], also: Option<&[Vec<Pt>]>) -> Option<(f64, f64)> {
    let r = rings.iter().max_by(|a, b| {
        ring_area(a).partial_cmp(&ring_area(b)).unwrap_or(Ordering::Equal)
    })?;
    let ok = |x: f64, y: f64| point_in_ring(x, y, r) && also.map(|rs| point_in_rings(x, y, rs)).unwrap_or(true);
    let (cx, cy) = centroid_of(&[r.clone()]);
    if r.len() >= 3 && ok(cx, cy) {
        return Some((cx, cy));
    }
    let (mut minx, mut miny, mut maxx, mut maxy) = (f64::INFINITY, f64::INFINITY, -f64::INFINITY, -f64::INFINITY);
    for (x, y) in r {
        minx = minx.min(*x); maxx = maxx.max(*x);
        miny = miny.min(*y); maxy = maxy.max(*y);
    }
    if !(minx.is_finite() && miny.is_finite() && maxx.is_finite() && maxy.is_finite()) {
        return r.first().copied();
    }
    let tx = cx.clamp(minx, maxx);
    let ty = cy.clamp(miny, maxy);
    let mut best: Option<(f64, (f64, f64))> = None;
    for step in 1..=64 {
        let y = miny + (maxy - miny) * (step as f64) / 65.0;
        let mut xs: Vec<f64> = Vec::new();
        let n = r.len();
        for i in 0..n {
            let (x1, y1) = r[i];
            let (x2, y2) = r[(i + 1) % n];
            if (y1 > y) != (y2 > y) {
                xs.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1));
            }
        }
        xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
        let mut i = 0;
        while i + 1 < xs.len() {
            if xs[i + 1] > xs[i] {
                for f in [0.5, 0.25, 0.75, 0.1, 0.9] {
                    let x = xs[i] + (xs[i + 1] - xs[i]) * f;
                    if ok(x, y) {
                        let d = (x - tx).powi(2) + (y - ty).powi(2);
                        if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, (x, y))); }
                        break;
                    }
                }
            }
            i += 2;
        }
    }
    if let Some((_, p)) = best { return Some(p); }
    for gy in 0..=80 {
        let y = miny + (maxy - miny) * (gy as f64) / 80.0;
        for gx in 0..=80 {
            let x = minx + (maxx - minx) * (gx as f64) / 80.0;
            if ok(x, y) { return Some((x, y)); }
        }
    }
    None
}

fn interior_point(rings: &[Vec<Pt>], also: Option<&[Vec<Pt>]>) -> Option<(f64, f64)> {
    if let Some(a) = also {
        return interior_point_checked(rings, Some(a))
            .or_else(|| interior_point_checked(a, Some(rings)));
    }
    interior_point_checked(rings, None).or_else(|| {
        let r = rings.iter().max_by(|a, b| {
            ring_area(a).partial_cmp(&ring_area(b)).unwrap_or(Ordering::Equal)
        })?;
        let (cx, cy) = centroid_of(&[r.clone()]);
        if point_in_ring(cx, cy, r) { Some((cx, cy)) }
        else {
            let n = r.len().max(1) as f64;
            Some((r.iter().map(|p| p.0).sum::<f64>() / n, r.iter().map(|p| p.1).sum::<f64>() / n))
        }
    })
}
fn bbox(rings: &[Vec<Pt>]) -> (f64, f64, f64, f64) {
    let mut b = (180.0, 90.0, -180.0, -90.0);
    for r in rings {
        for (x, y) in r {
            if *x < b.0 { b.0 = *x; }
            if *y < b.1 { b.1 = *y; }
            if *x > b.2 { b.2 = *x; }
            if *y > b.3 { b.3 = *y; }
        }
    }
    b
}

fn quant(x: f64, y: f64) -> (i64, i64) {
    ((x * 100.0).round() as i64, (y * 100.0).round() as i64)
}

fn prop_str(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).map(|s| s.to_string()).filter(|s| !s.is_empty())
}
fn prop_f64(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(|x| x.as_f64())
}

fn palette() -> Vec<&'static str> {
    // Rich, readable command-map colours; neighbours never share one.
    vec![
        "#3f7fbf", "#b8524c", "#4f9a63", "#c48f3a", "#7b63b5", "#3f9a98",
        "#b56a91", "#7e9146", "#c9783d", "#4d6fa8", "#9c4b5c", "#3d8668",
        "#b09a3f", "#6d5da6", "#35838f", "#a35f44", "#5f8239", "#8f5a8f",
        "#2f76a6", "#a9444f", "#4c8f52", "#b67f2f", "#6453a0", "#3a8c8a",
    ]
}

fn main() {
    let ne_dir = std::env::var("NE_DIR").unwrap_or_else(|_| "/tmp/opencode/ne".to_string());
    let out_dir = std::env::var("WORLD_OUT").unwrap_or_else(|_| "client/static/world".to_string());
    fs::create_dir_all(&out_dir).expect("create out dir");
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
    let curated: Vec<Value> = serde_json::from_str(&fs::read_to_string(root.join("data/curated_points.json")).unwrap()).unwrap();
    let straits: Vec<Value> = serde_json::from_str(&fs::read_to_string(root.join("data/straits.json")).unwrap()).unwrap();

    let a0 = read_geo(&ne_dir, "ne_10m_admin_0_countries");
    let a1 = read_geo(&ne_dir, "ne_10m_admin_1_states_provinces");
    let places = read_geo(&ne_dir, "ne_10m_populated_places");
    let ports = read_geo(&ne_dir, "ne_10m_ports");
    let airports = read_geo(&ne_dir, "ne_10m_airports");
    let roads = read_geo(&ne_dir, "ne_10m_roads");
    let railroads = read_geo(&ne_dir, "ne_10m_railroads");
    let marine = read_geo(&ne_dir, "ne_10m_geography_marine_polys");
    let regions = read_geo(&ne_dir, "ne_10m_geography_regions_polys");
    let rivers = read_geo(&ne_dir, "ne_10m_rivers_lake_centerlines");

    // ---------- Countries ----------
    struct Country {
        code: String,
        name: String,
        fa: String,
        iso2: String,
        continent: String,
        subregion: String,
        economy: String,
        income: String,
        ctype: String,
        sovereign: String,
        pop: f64,
        gdp_md: f64,
        area: f64,
        lat: f64,
        lon: f64,
        disputed: bool,
        capital: Option<usize>,
        color: String,
        military: i64,
        tier: i64,
        rings_full: Vec<Vec<Pt>>,
        lod0: Vec<Vec<Pt>>,
    }
    let mut countries: Vec<Country> = Vec::new();
    let mut code_to_c: HashMap<String, usize> = HashMap::new();
    for f in &a0 {
        let p = &f["properties"];
        let code = prop_str(p, "ADM0_A3").unwrap_or_else(|| format!("X{}", countries.len()));
        let ctype = prop_str(p, "TYPE").unwrap_or_default();
        let disputed = matches!(ctype.as_str(), "Disputed" | "Indeterminate" | "Lease");
        let rings_full = extract_rings(&f["geometry"]);
        let area: f64 = rings_full.iter().map(|r| ring_area(r)).sum();
        let mut lod0 = Vec::new();
        for r in &rings_full {
            let a = ring_area(r);
            if a < 8.0 && rings_full.len() > 1 { continue; }
            if let Some(s) = simplify_ring_tiered(r, 1.00) { lod0.push(s); }
        }
        if lod0.is_empty() {
            // keep at least the largest ring even if tiny (small island states)
            if let Some(r) = rings_full.iter().max_by(|a, b| ring_area(a).partial_cmp(&ring_area(b)).unwrap()) {
                if let Some(s) = simplify_ring_tiered(r, 0.01) { lod0.push(s); }
            }
        }
        let cid = countries.len();
        code_to_c.insert(code.clone(), cid);
        countries.push(Country {
            code,
            name: prop_str(p, "NAME").or_else(|| prop_str(p, "ADMIN")).unwrap_or_default(),
            fa: prop_str(p, "NAME_FA").unwrap_or_default(),
            iso2: prop_str(p, "ISO_A2").or_else(|| prop_str(p, "ISO_A2_EH")).unwrap_or_default(),
            continent: prop_str(p, "CONTINENT").unwrap_or_default(),
            subregion: prop_str(p, "SUBREGION").unwrap_or_default(),
            economy: prop_str(p, "ECONOMY").unwrap_or_default(),
            income: prop_str(p, "INCOME_GRP").unwrap_or_default(),
            ctype,
            sovereign: prop_str(p, "SOVEREIGNT").unwrap_or_default(),
            pop: prop_f64(p, "POP_EST").unwrap_or(0.0),
            gdp_md: prop_f64(p, "GDP_MD").unwrap_or(0.0),
            area,
            lat: prop_f64(p, "LABEL_Y").unwrap_or(0.0),
            lon: prop_f64(p, "LABEL_X").unwrap_or(0.0),
            disputed,
            capital: None,
            color: String::new(),
            military: 0,
            tier: 3,
            rings_full,
            lod0,
        });
    }

    // ---------- Provinces ----------
    struct Prov {
        pid: usize,
        cid: usize,
        name: String,
        fa: String,
        ptype: String,
        lat: f64,
        lon: f64,
        area: f64,
        disputed: bool,
        cap: bool,
        rings_full: Vec<Vec<Pt>>,
        lod1: Vec<Vec<Pt>>,
        lod2: Vec<Vec<Pt>>,
        pop: f64,
        gdp: f64,
        industry: f64,
        terrain: String,
        port: i64,
        air: i64,
        base_port: i64,
        base_air: i64,
    }
    let mut provs: Vec<Prov> = Vec::new();
    let mut provs_by_c: Vec<Vec<usize>> = vec![Vec::new(); countries.len()];
    for f in &a1 {
        let p = &f["properties"];
        let code = prop_str(p, "adm0_a3").unwrap_or_default();
        let cid = match code_to_c.get(&code) { Some(v) => *v, None => continue };
        let rings_full = extract_rings(&f["geometry"]);
        let mut lod1 = Vec::new();
        let mut lod2 = Vec::new();
        for r in &rings_full {
            let a = ring_area(r);
            if a < 0.02 && rings_full.len() > 1 { continue; }
            if let Some(s) = simplify_ring_tiered(r, 0.44) { lod1.push(s); }
            if let Some(s) = simplify_ring_tiered(r, 0.23) { lod2.push(s); }
        }
        if lod1.is_empty() {
            if let Some(r) = rings_full.iter().max_by(|a, b| ring_area(a).partial_cmp(&ring_area(b)).unwrap()) {
                // Tiny island/microstate polygons collapse at 2 decimals; keep a 4-decimal land ring.
                if let Some(s) = quantize_ring(r, 4) { lod1.push(s.clone()); lod2.push(s); }
            }
        }
        if lod2.is_empty() { lod2 = lod1.clone(); }
        let mut name = prop_str(p, "name_en").or_else(|| prop_str(p, "name")).unwrap_or_default();
        let mut fa = prop_str(p, "name_fa").unwrap_or_default();
        if name.is_empty() {
            let note = prop_str(p, "note").unwrap_or_default();
            if note.to_lowercase().contains("minor island") {
                name = format!("{} Minor Islands", countries[cid].name);
                fa = format!("جزایر کوچک {}", countries[cid].fa);
            } else if let Some(g) = prop_str(p, "gn_name").or_else(|| prop_str(p, "woe_name")) {
                name = g;
            } else {
                name = format!("{} Province", countries[cid].name);
                fa = format!("استان {}", countries[cid].fa);
            }
        }
        if fa.is_empty() { fa = name.clone(); }
        let disputed = countries[cid].disputed || {
            let l = name.to_lowercase();
            l.contains("crimea") || l.contains("kashmir") || l.contains("nagorno") || l.contains("abkhaz") || l.contains("south ossetia") || l.contains("transnistria") || l.contains("somaliland")
        };
        let pid = provs.len();
        let (lon, lat) = interior_point(&lod2, Some(&lod1))
            .or_else(|| interior_point(&lod1, Some(&lod2)))
            .unwrap_or_else(|| {
                (prop_f64(p, "longitude").unwrap_or(0.0), prop_f64(p, "latitude").unwrap_or(0.0))
            });
        let area: f64 = rings_full.iter().map(|r| ring_area(r)).sum();
        provs_by_c[cid].push(pid);
        provs.push(Prov {
            pid, cid, name, fa,
            ptype: prop_str(p, "type_en").unwrap_or_else(|| "Province".to_string()),
            lat, lon, area, disputed, cap: false,
            rings_full, lod1, lod2,
            pop: 0.0, gdp: 0.0, industry: 0.0,
            terrain: "plains".to_string(), port: 0, air: 0, base_port: 0, base_air: 0,
        });
    }
    let nprov = provs.len();

    // bbox index for province lookup per country
    let prov_bbox: Vec<(f64, f64, f64, f64)> = provs.iter().map(|p| bbox(&p.rings_full)).collect();

    // ---------- Terrain from real NE geography regions ----------
    // Pre-extract region polygons with class.
    struct RegPoly { class: String, bbox: (f64, f64, f64, f64), rings: Vec<Vec<Pt>> }
    let mut reg_polys: Vec<RegPoly> = Vec::new();
    for f in &regions {
        let p = &f["properties"];
        let class = prop_str(p, "FEATURECLA").unwrap_or_default();
        if !matches!(class.as_str(), "Range/mtn" | "Desert" | "Plateau" | "Plain" | "Lowland" | "Valley" | "Tundra" | "Wetlands" | "Basin" | "Delta") { continue; }
        let mut rings: Vec<Vec<Pt>> = Vec::new();
        match f["geometry"]["type"].as_str().unwrap_or("") {
            "Polygon" => {
                if let Some(arr) = f["geometry"]["coordinates"].as_array() {
                    if let Some(r) = arr.first().and_then(|r| r.as_array()) { rings.push(parse_ring(r)); }
                }
            }
            "MultiPolygon" => {
                if let Some(polys) = f["geometry"]["coordinates"].as_array() {
                    for poly in polys {
                        if let Some(r) = poly.as_array().and_then(|p| p.first()).and_then(|r| r.as_array()) { rings.push(parse_ring(r)); }
                    }
                }
            }
            _ => {}
        }
        if rings.is_empty() { continue; }
        let b = bbox(&rings);
        reg_polys.push(RegPoly { class, bbox: b, rings });
    }
    for p in provs.iter_mut() {
        let mut found: Option<(i32, String)> = None; // priority
        let prio = |c: &str| -> i32 {
            match c {
                "Range/mtn" => 6, "Desert" => 5, "Tundra" => 4, "Wetlands" => 4,
                "Plateau" => 3, "Plain" | "Lowland" | "Valley" | "Basin" | "Delta" => 1, _ => 0,
            }
        };
        for rp in &reg_polys {
            if p.lon < rp.bbox.0 || p.lon > rp.bbox.2 || p.lat < rp.bbox.1 || p.lat > rp.bbox.3 { continue; }
            if point_in_rings(p.lon, p.lat, &rp.rings) {
                let pr = prio(&rp.class);
                if found.as_ref().map(|(f, _)| pr > *f).unwrap_or(true) {
                    let t = match rp.class.as_str() {
                        "Range/mtn" => "mountain", "Desert" => "desert", "Tundra" => "tundra",
                        "Wetlands" => "marsh", "Plateau" => "plateau", "Basin" => "basin",
                        "Plain" | "Lowland" | "Valley" | "Delta" => "plains", _ => "plains",
                    };
                    found = Some((pr, t.to_string()));
                }
            }
        }
        if let Some((_, t)) = found { p.terrain = t; }
        else if p.lat.abs() > 66.0 { p.terrain = "tundra".to_string(); }
        else if p.lat.abs() < 12.0 && p.terrain == "plains" { p.terrain = "jungle".to_string(); }
    }

    // ---------- Cities, capitals, province population ----------
    struct City { name: String, fa: String, lat: f64, lon: f64, pop: f64, cap: bool, cid: usize, pid: usize, adm1: String }
    let mut cities: Vec<City> = Vec::new();
    let mut prov_city_pop: Vec<f64> = vec![0.0; nprov];
    let mut prov_capital: Vec<Option<usize>> = vec![None; nprov]; // pid store capital city idx
    let mut country_cap_city: Vec<Option<usize>> = vec![None; countries.len()];
    {
    let find_prov_for_point = |lon: f64, lat: f64, cid: usize| -> Option<usize> {
        let mut best: Option<(f64, usize)> = None;
        for &pid in &provs_by_c[cid] {
            let b = prov_bbox[pid];
            if lon >= b.0 - 0.01 && lon <= b.2 + 0.01 && lat >= b.1 - 0.01 && lat <= b.3 + 0.01 {
                if point_in_rings(lon, lat, &provs[pid].rings_full) { return Some(pid); }
            }
            let d = (provs[pid].lon - lon).powi(2) + (provs[pid].lat - lat).powi(2);
            if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, pid)); }
        }
        best.map(|(_, pid)| pid)
    };
    for f in &places {
        let p = &f["properties"];
        let code = prop_str(p, "ADM0_A3").unwrap_or_default();
        let cid = match code_to_c.get(&code) { Some(c) => *c, None => continue };
        let geom = &f["geometry"];
        let coords = geom["coordinates"].as_array();
        let (lon, lat) = match coords {
            Some(a) if a.len() >= 2 => (a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(0.0)),
            _ => (prop_f64(p, "LONGITUDE").unwrap_or(0.0), prop_f64(p, "LATITUDE").unwrap_or(0.0)),
        };
        let pid = match find_prov_for_point(lon, lat, cid) { Some(x) => x, None => continue };
        let name = prop_str(p, "NAME").or_else(|| prop_str(p, "NAMEASCII")).unwrap_or_default();
        let fa = prop_str(p, "NAME_FA").unwrap_or_else(|| name.clone());
        let pop = prop_f64(p, "POP_MAX").unwrap_or(0.0).max(0.0);
        let is_cap = p.get("ADM0CAP").and_then(|v| v.as_i64()).unwrap_or(0) == 1;
        let idx = cities.len();
        prov_city_pop[pid] += pop;
        if is_cap && country_cap_city[cid].is_none() {
            country_cap_city[cid] = Some(idx);
            prov_capital[pid] = Some(idx);
        }
        cities.push(City {
            name, fa, lat, lon, pop, cap: is_cap, cid, pid,
            adm1: prop_str(p, "ADM1NAME").unwrap_or_default(),
        });
    }
    }
    // fallback capital: largest-pop province in country
    for cid in 0..countries.len() {
        if country_cap_city[cid].is_none() && !provs_by_c[cid].is_empty() {
            let pid = *provs_by_c[cid].iter().max_by(|&&a, &&b| {
                prov_city_pop[a].partial_cmp(&prov_city_pop[b]).unwrap()
                    .then(provs[a].area.partial_cmp(&provs[b].area).unwrap())
            }).unwrap();
            provs[pid].cap = true;
            countries[cid].capital = Some(pid);
        } else if let Some(cidx) = country_cap_city[cid] {
            let pid = cities[cidx].pid;
            provs[pid].cap = true;
            countries[cid].capital = Some(pid);
        }
    }

    // Distribute country population: city sums + residual by area share.
    for cid in 0..countries.len() {
        let pids = &provs_by_c[cid];
        if pids.is_empty() { continue; }
        let cpop = countries[cid].pop.max(1000.0);
        let city_sum: f64 = pids.iter().map(|&p| prov_city_pop[p]).sum();
        let residual = (cpop - city_sum).max(0.0);
        let total_area: f64 = pids.iter().map(|&p| provs[p].area.max(0.01)).sum();
        for &pid in pids {
            let share = provs[pid].area.max(0.01) / total_area;
            provs[pid].pop = (prov_city_pop[pid] + residual * share).max(500.0);
        }
        // if city_sum exceeds country pop (rare estimates), scale city part down
        let assigned: f64 = pids.iter().map(|&p| provs[p].pop).sum();
        if assigned > cpop * 1.05 {
            let k = cpop / assigned;
            for &pid in pids { provs[pid].pop *= k; }
        }
    }
    // province GDP split by population; industry index; province stat formula
    let total_country_pop: f64 = countries.iter().map(|c| c.pop).sum::<f64>().max(1.0);
    let global_gdp: f64 = countries.iter().map(|c| c.gdp_md).sum::<f64>().max(1.0);
    let mut country_pop_check: Vec<f64> = vec![0.0; countries.len()];
    for p in provs.iter() { country_pop_check[p.cid] += p.pop; }
    for p in provs.iter_mut() {
        let cp = country_pop_check[p.cid].max(1.0);
        p.gdp = countries[p.cid].gdp_md * (p.pop / cp);
        p.industry = ((p.gdp.max(0.0)).sqrt() * 2.0).min(100.0);
    }
    // Country military derived formula (documented public estimate; not operational data)
    for c in countries.iter_mut() {
        let pop_m = (c.pop / 1_000_000.0).max(0.01);
        let gdp_b = (c.gdp_md / 1000.0).max(0.01);
        let score = (gdp_b * 2.2).sqrt() * (pop_m.powf(0.12)) * 3.2;
        c.military = score.round().clamp(1.0, 100.0) as i64;
        c.tier = if c.military >= 75 { 1 } else if c.military >= 45 { 2 } else if c.military >= 22 { 3 } else if c.military >= 8 { 4 } else { 5 };
    }

    // ---------- Ports / airports assignment ----------
    struct PortRec { name: String, lat: f64, lon: f64, pid: usize, zone: Option<usize> }
    let mut port_recs: Vec<PortRec> = Vec::new();
    struct AirportRec { name: String, fa: String, code: String, lat: f64, lon: f64, pid: usize, kind: String }
    let mut airport_recs: Vec<AirportRec> = Vec::new();
    {
    let nearest_or_containing = |lon: f64, lat: f64| -> Option<usize> {
        let mut best: Option<(f64, usize)> = None;
        let mut contained: Option<(f64, usize)> = None;
        for pid in 0..nprov {
            let b = prov_bbox[pid];
            if lon < b.0 - 0.5 || lon > b.2 + 0.5 || lat < b.1 - 0.5 || lat > b.3 + 0.5 { continue; }
            if lon >= b.0 && lon <= b.2 && lat >= b.1 && lat <= b.3 && point_in_rings(lon, lat, &provs[pid].rings_full) {
                let d = (provs[pid].lon - lon).powi(2) + (provs[pid].lat - lat).powi(2);
                if contained.map(|(bd, _)| d < bd).unwrap_or(true) { contained = Some((d, pid)); }
            }
            let d = (provs[pid].lon - lon).powi(2) + (provs[pid].lat - lat).powi(2);
            if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, pid)); }
        }
        contained.or(best).map(|(_, p)| p)
    };
    for f in &ports {
        let p = &f["properties"];
        let coords = f["geometry"]["coordinates"].as_array();
        let (lon, lat) = match coords { Some(a) if a.len() >= 2 => (a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(0.0)), _ => continue };
        let pid = match nearest_or_containing(lon, lat) { Some(x) => x, None => continue };
        port_recs.push(PortRec { name: prop_str(p, "name").unwrap_or_default(), lat, lon, pid, zone: None });
    }
    for f in &airports {
        let p = &f["properties"];
        let coords = f["geometry"]["coordinates"].as_array();
        let (lon, lat) = match coords { Some(a) if a.len() >= 2 => (a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(0.0)), _ => continue };
        let pid = match nearest_or_containing(lon, lat) { Some(x) => x, None => continue };
        let name = prop_str(p, "name").unwrap_or_default();
        let kind = prop_str(p, "type").unwrap_or_else(|| "small".to_string());
        airport_recs.push(AirportRec {
            name: name.clone(),
            fa: prop_str(p, "name_fa").unwrap_or(name),
            code: prop_str(p, "iata_code").or_else(|| prop_str(p, "gps_code")).unwrap_or_default(),
            lat, lon, pid, kind,
        });
    }
    }
    for pr in &port_recs { provs[pr.pid].base_port += 1; }
    for ar in &airport_recs { provs[ar.pid].base_air += 1; }
    for p in provs.iter_mut() {
        p.port = (p.base_port + if p.port > 0 { 0 } else { 0 }).min(5);
        if p.base_port > 0 { p.port = (1 + p.base_port).min(5); }
        if p.base_air > 0 { p.air = (1 + p.base_air).min(5); }
        if p.cap { p.port = p.port.max(1); p.air = p.air.max(2); }
    }

    // ---------- Land adjacency from shared border segments/vertices ----------
    let mut seg_map: HashMap<(i64, i64, i64, i64), Vec<usize>> = HashMap::new();
    let mut vert_map: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    for p in &provs {
        let mut seen_seg: HashSet<(i64, i64, i64, i64)> = HashSet::new();
        let mut seen_v: HashSet<(i64, i64)> = HashSet::new();
        for r in &p.rings_full {
            let n = r.len();
            for i in 0..n {
                let (x1, y1) = quant(r[i].0, r[i].1);
                let (x2, y2) = quant(r[(i + 1) % n].0, r[(i + 1) % n].1);
                if x1 == x2 && y1 == y2 { continue; }
                let k = if (x1, y1) < (x2, y2) { (x1, y1, x2, y2) } else { (x2, y2, x1, y1) };
                if seen_seg.insert(k) {
                    let e = seg_map.entry(k).or_default();
                    if !e.contains(&p.pid) { e.push(p.pid); }
                }
                let vk = (x1, y1);
                if seen_v.insert(vk) {
                    let e = vert_map.entry(vk).or_default();
                    if !e.contains(&p.pid) { e.push(p.pid); }
                }
            }
        }
    }
    let mut land_pairs: BTreeSet<(usize, usize)> = BTreeSet::new();
    for pids in seg_map.values() {
        if pids.len() >= 2 {
            for i in 0..pids.len() { for j in (i + 1)..pids.len() {
                let (a, b) = if pids[i] < pids[j] { (pids[i], pids[j]) } else { (pids[j], pids[i]) };
                land_pairs.insert((a, b));
            }}
        }
    }
    // shared vertices: count shared vertices per pair; require >= 2 to reduce quadripoint noise
    let mut vert_pair_count: HashMap<(usize, usize), u32> = HashMap::new();
    for pids in vert_map.values() {
        if pids.len() >= 2 && pids.len() <= 6 {
            for i in 0..pids.len() { for j in (i + 1)..pids.len() {
                let (a, b) = if pids[i] < pids[j] { (pids[i], pids[j]) } else { (pids[j], pids[i]) };
                *vert_pair_count.entry((a, b)).or_insert(0) += 1;
            }}
        }
    }
    for (pair, cnt) in vert_pair_count {
        if cnt >= 3 { land_pairs.insert(pair); }
    }
    // Fallback: provinces with no land neighbour connect to nearest distinct province within 0.25 deg
    {
        let mut cells: HashMap<(i32, i32), Vec<usize>> = HashMap::new();
        for p in &provs {
            cells.entry(((p.lon * 4.0).floor() as i32, (p.lat * 4.0).floor() as i32)).or_default().push(p.pid);
        }
        let mut neighbors_count: Vec<u32> = vec![0; nprov];
        for &(a, b) in &land_pairs { neighbors_count[a] += 1; neighbors_count[b] += 1; }
        for p in &provs {
            if neighbors_count[p.pid] > 0 { continue; }
            let cx = (p.lon * 4.0).floor() as i32;
            let cy = (p.lat * 4.0).floor() as i32;
            let mut best: Option<(f64, usize)> = None;
            for dx in -1..=1 { for dy in -1..=1 {
                if let Some(list) = cells.get(&(cx + dx, cy + dy)) {
                    for &q in list {
                        if q == p.pid { continue; }
                        let d = haversine((p.lon, p.lat), (provs[q].lon, provs[q].lat));
                        if d <= 45.0 && best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, q)); }
                    }
                }
            }}
            if let Some((_, q)) = best {
                let pair = if p.pid < q { (p.pid, q) } else { (q, p.pid) };
                land_pairs.insert(pair);
            }
        }
    }
    // Build constructed country adjacency for greedy colouring
    let mut country_adj: BTreeSet<(usize, usize)> = BTreeSet::new();
    for &(a, b) in &land_pairs {
        let (ca, cb) = (provs[a].cid, provs[b].cid);
        if ca != cb {
            let pair = if ca < cb { (ca, cb) } else { (cb, ca) };
            country_adj.insert(pair);
        }
    }
    // Greedy colouring
    {
        let pal = palette();
        let mut adj_list: Vec<Vec<usize>> = vec![Vec::new(); countries.len()];
        for &(a, b) in &country_adj { adj_list[a].push(b); adj_list[b].push(a); }
        for cid in 0..countries.len() {
            let mut used: HashSet<usize> = HashSet::new();
            for &n in &adj_list[cid] {
                if !countries[n].color.is_empty() {
                    if let Some(pos) = pal.iter().position(|&x| x == countries[n].color) { used.insert(pos); }
                }
            }
            let start = (cid * 7 + cid / 3) % pal.len();
            let idx = (0..pal.len()).map(|k| (start + k) % pal.len()).find(|i| !used.contains(i)).unwrap_or(start);
            countries[cid].color = pal[idx].to_string();
        }
    }

    // ---------- Resources from curated POIs + terrain suitability ----------
    let mut curated_json: Vec<Value> = Vec::new();
    // resource arrays per province
    struct Res { oil: f64, gas: f64, food: f64, minerals: f64 }
    let mut res: Vec<Res> = provs.iter().map(|p| {
        let food = match p.terrain.as_str() {
            "plains" | "delta" | "basin" => (p.pop / 2_000_000.0).min(40.0) + 10.0,
            "jungle" => 15.0, "marsh" => 8.0, "desert" => 2.0, "mountain" => 4.0, "plateau" => 6.0, _ => 5.0,
        };
        let minerals = match p.terrain.as_str() {
            "mountain" => 20.0, "plateau" => 15.0, "desert" => 8.0, _ => 4.0,
        };
        Res { oil: 0.0, gas: 0.0, food, minerals }
    }).collect();
    {
    let find_prov_for_point = |lon: f64, lat: f64, cid: usize| -> Option<usize> {
        let mut best: Option<(f64, usize)> = None;
        for &pid in &provs_by_c[cid] {
            let b = prov_bbox[pid];
            if lon >= b.0 - 0.01 && lon <= b.2 + 0.01 && lat >= b.1 - 0.01 && lat <= b.3 + 0.01 {
                if point_in_rings(lon, lat, &provs[pid].rings_full) { return Some(pid); }
            }
            let d = (provs[pid].lon - lon).powi(2) + (provs[pid].lat - lat).powi(2);
            if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, pid)); }
        }
        best.map(|(_, pid)| pid)
    };
    let nearest_or_containing = |lon: f64, lat: f64| -> Option<usize> {
        let mut best: Option<(f64, usize)> = None;
        let mut contained: Option<(f64, usize)> = None;
        for pid in 0..nprov {
            let b = prov_bbox[pid];
            if lon < b.0 - 0.5 || lon > b.2 + 0.5 || lat < b.1 - 0.5 || lat > b.3 + 0.5 { continue; }
            if lon >= b.0 && lon <= b.2 && lat >= b.1 && lat <= b.3 && point_in_rings(lon, lat, &provs[pid].rings_full) {
                let d = (provs[pid].lon - lon).powi(2) + (provs[pid].lat - lat).powi(2);
                if contained.map(|(bd, _)| d < bd).unwrap_or(true) { contained = Some((d, pid)); }
            }
            let d = (provs[pid].lon - lon).powi(2) + (provs[pid].lat - lat).powi(2);
            if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, pid)); }
        }
        contained.or(best).map(|(_, p)| p)
    };
    let point_prov = |lon: f64, lat: f64, code: &str| -> Option<usize> {
        if let Some(&cid) = code_to_c.get(code) {
            find_prov_for_point(lon, lat, cid)
        } else { nearest_or_containing(lon, lat) }
    };
    let mut add_res = |pid: usize, cat: &str| {
        match cat {
            "oil" => { res[pid].oil = (res[pid].oil + 55.0).min(100.0); res[pid].gas = (res[pid].gas + 10.0).min(100.0); },
            "gas" => { res[pid].gas = (res[pid].gas + 65.0).min(100.0); res[pid].oil = (res[pid].oil + 8.0).min(100.0); },
            "mine" => { res[pid].minerals = (res[pid].minerals + 45.0).min(100.0); },
            _ => {}
        }
    };
    for cp in &curated {
        let lat = cp["lat"].as_f64().unwrap_or(0.0);
        let lon = cp["lon"].as_f64().unwrap_or(0.0);
        let code = cp["country"].as_str().unwrap_or("");
        let pid = point_prov(lon, lat, code);
        let cat = cp["cat"].as_str().unwrap_or("");
        if let Some(pid) = pid {
            add_res(pid, cat);
            curated_json.push(json!({
                "cat": cat,
                "name": cp["name"], "fa": cp["fa"],
                "lat": lat, "lon": lon, "pid": pid,
                "c": provs[pid].cid
            }));
        }
    }
    }

    // ---------- Sea zones from marine polygons ----------
    struct SeaZone { name: String, fa: String, class: String, lat: f64, lon: f64, rings_full: Vec<Vec<Pt>>, polys: Vec<Vec<Pt>> }
    let mut sea_zones: Vec<SeaZone> = Vec::new();
    let mut sea_name_to_id: HashMap<String, usize> = HashMap::new();
    for f in &marine {
        let p = &f["properties"];
        let class = prop_str(p, "featurecla").unwrap_or_default();
        if !matches!(class.as_str(), "ocean" | "sea" | "gulf" | "channel" | "strait" | "bay" | "sound") { continue; }
        let name = prop_str(p, "name").unwrap_or_default();
        if name.is_empty() { continue; }
        let rings_full = extract_rings(&f["geometry"]);
        if rings_full.is_empty() { continue; }
        let mut polys = Vec::new();
        for r in &rings_full {
            let a = ring_area(r);
            if a < 200.0 && rings_full.len() > 1 { continue; }
            if let Some(s) = simplify_ring(r, 0.25) { polys.push(s); }
        }
        if polys.is_empty() {
            if let Some(r) = rings_full.iter().max_by(|a, b| ring_area(a).partial_cmp(&ring_area(b)).unwrap()) {
                if let Some(s) = simplify_ring(r, 0.05) { polys.push(s); }
            }
        }
        let (clon, clat) = centroid_of(&rings_full);
        let id = sea_zones.len();
        sea_name_to_id.insert(name.to_lowercase(), id);
        sea_zones.push(SeaZone {
            name,
            fa: prop_str(p, "name_fa").unwrap_or_default(),
            class, lat: clat, lon: clon, rings_full, polys,
        });
    }
    // assign ports to sea zone
    for pr in port_recs.iter_mut() {
        let mut best: Option<(f64, usize)> = None;
        for (zi, z) in sea_zones.iter().enumerate() {
            let b = bbox(&z.rings_full);
            if pr.lon < b.0 - 2.5 || pr.lon > b.2 + 2.5 || pr.lat < b.1 - 2.5 || pr.lat > b.3 + 2.5 { continue; }
            if point_in_rings(pr.lon, pr.lat, &z.rings_full) { best = Some((0.0, zi)); break; }
            let d = (z.lon - pr.lon).powi(2) + (z.lat - pr.lat).powi(2);
            if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, zi)); }
        }
        if let Some((d, zi)) = best {
            if d < 900.0 { pr.zone = Some(zi); }
        }
    }
    // sea zone edges: straits + proximity (k nearest different zones within 2500km) + shared boundary
    let mut sea_edges: BTreeSet<(usize, usize)> = BTreeSet::new();
    let add_sea_edge = |a: usize, b: usize, set: &mut BTreeSet<(usize, usize)>| {
        if a == b { return; }
        let (x, y) = if a < b { (a, b) } else { (b, a) };
        set.insert((x, y));
    };
    // shared marine boundary segments
    {
        let mut sm: HashMap<(i64, i64, i64, i64), Vec<usize>> = HashMap::new();
        for (zi, z) in sea_zones.iter().enumerate() {
            for r in &z.rings_full {
                let n = r.len();
                for i in 0..n {
                    let (x1, y1) = quant(r[i].0, r[i].1);
                    let (x2, y2) = quant(r[(i + 1) % n].0, r[(i + 1) % n].1);
                    if x1 == x2 && y1 == y2 { continue; }
                    let k = if (x1, y1) < (x2, y2) { (x1, y1, x2, y2) } else { (x2, y2, x1, y1) };
                    let e = sm.entry(k).or_default();
                    if !e.contains(&zi) & (e.len() < 8) { e.push(zi); }
                }
            }
        }
        for zs in sm.values() {
            if zs.len() >= 2 && zs.len() <= 8 {
                for i in 0..zs.len() { for j in (i + 1)..zs.len() { add_sea_edge(zs[i], zs[j], &mut sea_edges); } }
            }
        }
    }
    // nearest zones for global naval connectivity
    for zi in 0..sea_zones.len() {
        let mut dists: Vec<(f64, usize)> = Vec::new();
        for zj in 0..sea_zones.len() {
            if zi == zj { continue; }
            let d = haversine((sea_zones[zi].lon, sea_zones[zi].lat), (sea_zones[zj].lon, sea_zones[zj].lat));
            dists.push((d, zj));
        }
        dists.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        for &(d, zj) in dists.iter().take(3) {
            if d < 3200.0 { add_sea_edge(zi, zj, &mut sea_edges); }
        }
    }
    // curated straits link named zones
    let mut straits_json: Vec<Value> = Vec::new();
    for s in &straits {
        let mut zids: Vec<usize> = Vec::new();
        if let Some(zs) = s["zones"].as_array() {
            for z in zs {
                let raw = z.as_str().unwrap_or("");
                if let Some(&zi) = sea_name_to_id.get(&raw.to_lowercase()) {
                    zids.push(zi);
                } else if let Some((_, &zi)) = sea_name_to_id.iter().find(|(k, _)| k.eq_ignore_ascii_case(raw) || k.contains(&raw.to_lowercase())) {
                    zids.push(zi);
                }
            }
        }
        if zids.len() >= 2 { add_sea_edge(zids[0], zids[1], &mut sea_edges); }
        let lat = s["lat"].as_f64().unwrap_or(0.0);
        let lon = s["lon"].as_f64().unwrap_or(0.0);
        straits_json.push(json!({
            "id": s["id"], "name": s["name"], "fa": s["fa"], "lat": lat, "lon": lon,
            "zones": zids,
        }));
    }

    // ---------- Province graph: road/rail/air ----------
    // haversine distance between province centroids
    let edge_km = |a: usize, b: usize| -> f64 {
        haversine((provs[a].lon, provs[a].lat), (provs[b].lon, provs[b].lat)).max(1.0)
    };
    // Road edges = land adjacency + same-country strategic links to ensure no isolated land province
    // (island provinces are connected via sea/air graph; we add nearest same-country link only if isolated on land AND inland/no port).
    let mut road_pairs = land_pairs.clone();
    {
        let mut deg: Vec<u32> = vec![0; nprov];
        for &(a, b) in &land_pairs { deg[a] += 1; deg[b] += 1; }
        for p in &provs {
            if deg[p.pid] > 0 || p.port > 0 { continue; }
            let mut best: Option<(f64, usize)> = None;
            for &q in &provs_by_c[p.cid] {
                if q == p.pid { continue; }
                let d = edge_km(p.pid, q);
                if best.map(|(bd, _)| d < bd).unwrap_or(true) { best = Some((d, q)); }
            }
            if let Some((_, q)) = best {
                let pair = if p.pid < q { (p.pid, q) } else { (q, p.pid) };
                road_pairs.insert(pair);
            }
        }
    }
    // rail: deterministic subset of road pairs between significant provinces + capital links
    let mut rail_pairs: BTreeSet<(usize, usize)> = BTreeSet::new();
    for &(a, b) in &road_pairs {
        let h = ((a * 73856093) ^ (b * 19349663)) % 100;
        let ka = provs[a].pop > 1_500_000.0 || provs[a].cap;
        let kb = provs[b].pop > 1_500_000.0 || provs[b].cap;
        if (ka && kb) || (h < 22 && (provs[a].pop > 250_000.0 || provs[b].pop > 250_000.0)) {
            rail_pairs.insert((a, b));
        }
    }
    // Air: each province -> country capital (if province has air or is capital), and capitals -> nearest hubs.
    let mut air_pairs: BTreeSet<(usize, usize)> = BTreeSet::new();
    let mut hub_scores: Vec<(f64, usize)> = countries.iter().filter_map(|c| {
        c.capital.map(|p| (c.military as f64 + (provs[p].pop / 1_000_000.0), p))
    }).collect();
    hub_scores.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
    let hubs: Vec<usize> = hub_scores.iter().take(90).map(|&(_, p)| p).collect();
    for c in countries.iter() {
        if let Some(cap) = c.capital {
            for &pid in &provs_by_c[provs[cap].cid] {
                if pid == cap { continue; }
                if provs[pid].air > 0 || provs[pid].pop > 2_000_000.0 {
                    let pair = if pid < cap { (pid, cap) } else { (cap, pid) };
                    air_pairs.insert(pair);
                }
            }
        }
    }
    // country capitals to nearest 2 hubs globally
    let all_caps: Vec<usize> = countries.iter().filter_map(|c| c.capital).collect();
    for &cap in &all_caps {
        let mut ds: Vec<(f64, usize)> = hubs.iter().map(|&h| (edge_km(cap, h), h)).collect();
        ds.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        for &(_, h) in ds.iter().take(2) {
            if h == cap { continue; }
            let pair = if cap < h { (cap, h) } else { (h, cap) };
            air_pairs.insert(pair);
        }
    }
    // ensure every province with air can reach country capital (already); province->capital for capital itself via hubs.
    // remove any self loops
    air_pairs.retain(|&(a, b)| a != b);
    rail_pairs.retain(|&(a, b)| a != b);
    road_pairs.retain(|&(a, b)| a != b);

    // ---------- Simplified real display roads / rail / rivers ----------
    let mut roads_json: Vec<Value> = Vec::new();
    for f in &roads {
        let p = &f["properties"];
        let rtype = prop_str(p, "type").unwrap_or_default();
        if rtype.contains("Ferry") || rtype.contains("Track") { continue; }
        let rank = p.get("scalerank").and_then(|v| v.as_i64()).unwrap_or(9);
        if rank > 4 { continue; }
        let lines = extract_lines(&f["geometry"]);
        let mut out_lines: Vec<Value> = Vec::new();
        for l in &lines {
            if l.len() < 2 { continue; }
            let s = dp_simplify(l, 0.14);
            if s.len() < 2 { continue; }
            let mut flat: Vec<Value> = Vec::with_capacity(s.len() * 2);
            for (x, y) in &s {
                flat.push(json!(((x * 10.0).round()) / 10.0));
                flat.push(json!(((y * 10.0).round()) / 10.0));
            }
            if flat.len() >= 4 { out_lines.push(Value::Array(flat)); }
        }
        if !out_lines.is_empty() { roads_json.push(json!({"l": out_lines})); }
    }
    let mut rail_json: Vec<Value> = Vec::new();
    for f in &railroads {
        let p = &f["properties"];
        let rank = p.get("scalerank").and_then(|v| v.as_i64()).unwrap_or(9);
        if rank > 5 { continue; }
        let lines = extract_lines(&f["geometry"]);
        let mut out_lines: Vec<Value> = Vec::new();
        for l in &lines {
            if l.len() < 2 { continue; }
            let s = dp_simplify(l, 0.16);
            if s.len() < 2 { continue; }
            let mut flat: Vec<Value> = Vec::with_capacity(s.len() * 2);
            for (x, y) in &s {
                flat.push(json!(((x * 10.0).round()) / 10.0));
                flat.push(json!(((y * 10.0).round()) / 10.0));
            }
            if flat.len() >= 4 { out_lines.push(Value::Array(flat)); }
        }
        if !out_lines.is_empty() { rail_json.push(json!({"l": out_lines})); }
    }
    let mut rivers_json: Vec<Value> = Vec::new();
    for f in &rivers {
        let p = &f["properties"];
        if prop_str(p, "featurecla").unwrap_or_default() != "River" { continue; }
        let rank = p.get("scalerank").and_then(|v| v.as_i64()).unwrap_or(9);
        if rank > 4 { continue; }
        let lines = extract_lines(&f["geometry"]);
        let mut out_lines: Vec<Value> = Vec::new();
        for l in &lines {
            if l.len() < 2 { continue; }
            let s = dp_simplify(l, 0.20);
            if s.len() < 2 { continue; }
            let mut flat: Vec<Value> = Vec::with_capacity(s.len() * 2);
            for (x, y) in &s {
                flat.push(json!(((x * 10.0).round()) / 10.0));
                flat.push(json!(((y * 10.0).round()) / 10.0));
            }
            if flat.len() >= 4 { out_lines.push(Value::Array(flat)); }
        }
        if !out_lines.is_empty() { rivers_json.push(json!({"l": out_lines})); }
    }

    // ---------- Points: cities, ports, airports, curated ----------
    // Include all populated places (real world points, labels by zoom).
    let cities_json: Vec<Value> = cities.iter().map(|c| json!({
        "n": c.name, "fa": c.fa, "lat": round2(c.lat), "lon": round2(c.lon),
        "pop": c.pop.round(), "cap": c.cap, "c": c.cid, "p": c.pid,
    })).collect();
    let ports_json: Vec<Value> = port_recs.iter().map(|p| json!({
        "lat": round2(p.lat), "lon": round2(p.lon), "p": p.pid, "z": p.zone,
    })).collect();
    let airports_json: Vec<Value> = airport_recs.iter().map(|a| json!({
        "code": a.code, "lat": round2(a.lat), "lon": round2(a.lon),
        "p": a.pid, "k": a.kind,
    })).collect();

    // ---------- Build output JSON ----------
    let mut countries_json: Vec<Value> = Vec::new();
    for (cid, c) in countries.iter().enumerate() {
        let cprovs: Vec<usize> = provs_by_c[cid].clone();
        let oil: f64 = cprovs.iter().map(|&p| res[p].oil).sum::<f64>().min(100.0);
        let gas: f64 = cprovs.iter().map(|&p| res[p].gas).sum::<f64>().min(100.0);
        let food: f64 = cprovs.iter().map(|&p| res[p].food).sum::<f64>().min(100.0);
        let minerals: f64 = cprovs.iter().map(|&p| res[p].minerals).sum::<f64>().min(100.0);
        countries_json.push(json!({
            "id": c.code, "name": c.name, "fa": c.fa, "iso2": c.iso2,
            "continent": c.continent,
            "pop": c.pop.round(), "gdp": c.gdp_md.round(), "area": c.area.round(),
            "lat": round2(c.lat), "lon": round2(c.lon),
            "capital": c.capital, "color": c.color, "military": c.military, "tier": c.tier,
            "disputed": c.disputed,
            "res": {"oil": oil.round(), "gas": gas.round(), "food": food.round(), "minerals": minerals.round()},
            "provinceCount": cprovs.len(),
        }));
    }
    let mut provinces_json: Vec<Value> = Vec::new();
    for p in &provs {
        let (mut out_lon, mut out_lat) = (round4(p.lon), round4(p.lat));
        if !point_in_rings(out_lon, out_lat, &p.lod2) || !point_in_rings(out_lon, out_lat, &p.lod1) {
            out_lon = p.lon; out_lat = p.lat;
        }
        provinces_json.push(json!({
            "c": p.cid, "name": p.name, "fa": p.fa,
            "lat": out_lat, "lon": out_lon, "area": p.area.round(),
            "pop": p.pop.round(), "gdp": p.gdp.round(), "industry": p.industry.round(),
            "terrain": p.terrain, "port": p.port, "air": p.air, "cap": p.cap,
            "disputed": p.disputed,
            "res": {"oil": res[p.pid].oil.round(), "gas": res[p.pid].gas.round(),
                    "food": res[p.pid].food.round(), "minerals": res[p.pid].minerals.round()},
            "infra": (1.0 + (p.pop / 5_000_000.0).min(4.0) + if p.cap {2.0} else {0.0} + p.port as f64 + p.air as f64).min(10.0).round(),
            "defense": (1.0 + (p.pop / 8_000_000.0).min(3.0) + if p.cap {3.0} else {0.0} + if p.terrain == "mountain" {2.0} else {0.0}).min(10.0).round(),
        }));
    }
    let meta = json!({
        "version": "1.0.0",
        "generated": "2026-12-30",
        "projection": "equirectangular",
        "bounds": {"west": -180.0, "east": 180.0, "south": -85.0, "north": 85.0},
        "source": "Natural Earth 10m vector commit ca96624a56bd078437bca8184e78163e5039ad19",
        "counts": {
            "countries": countries.len(), "provinces": nprov,
            "cities": cities.len(), "ports": port_recs.len(), "airports": airport_recs.len(),
            "seaZones": sea_zones.len(), "straits": straits_json.len(),
            "landEdges": land_pairs.len(), "roadEdges": road_pairs.len(),
            "railEdges": rail_pairs.len(), "airEdges": air_pairs.len(),
            "curatedPoints": curated_json.len(),
        },
        "countries": countries_json.clone(),
        "provinces": provinces_json,
    });
    // First-paint meta: countries are tiny; province/point detail arrives with the map detail pass.
    let meta_base = json!({
        "version": "1.0.0",
        "generated": "2026-12-30",
        "projection": "equirectangular",
        "bounds": {"west": -180.0, "east": 180.0, "south": -85.0, "north": 85.0},
        "source": "Natural Earth 10m vector commit ca96624a56bd078437bca8184e78163e5039ad19",
        "counts": {
            "countries": countries.len(), "provinces": nprov,
            "cities": cities.len(), "ports": port_recs.len(), "airports": airport_recs.len(),
            "seaZones": sea_zones.len(), "straits": straits_json.len(),
            "landEdges": land_pairs.len(), "roadEdges": road_pairs.len(),
            "railEdges": rail_pairs.len(), "airEdges": air_pairs.len(),
            "curatedPoints": curated_json.len(),
        },
        "countries": countries_json,
        "provinces": [],
    });

    let lod0: Vec<Value> = countries.iter().map(|c| {
        Value::Array(c.lod0.iter().map(|r| Value::Array(flat_ring(r))).collect())
    }).collect();
    let lod1: Vec<Value> = provs.iter().map(|p| {
        Value::Array(p.lod1.iter().map(|r| Value::Array(flat_ring(r))).collect())
    }).collect();
    let lod2: Vec<Value> = provs.iter().map(|p| {
        Value::Array(p.lod2.iter().map(|r| Value::Array(flat_ring(r))).collect())
    }).collect();

    let land_edges: Vec<Value> = land_pairs.iter().map(|&(a, b)| json!([a, b, edge_km(a, b).round()])).collect();
    let road_edges: Vec<Value> = road_pairs.iter().map(|&(a, b)| json!([a, b, edge_km(a, b).round()])).collect();
    let rail_edges: Vec<Value> = rail_pairs.iter().map(|&(a, b)| json!([a, b, edge_km(a, b).round()])).collect();
    let air_edges: Vec<Value> = air_pairs.iter().map(|&(a, b)| json!([a, b, edge_km(a, b).round()])).collect();
    let sea_zones_json: Vec<Value> = sea_zones.iter().enumerate().map(|(i, z)| json!({
        "id": i, "name": z.name, "fa": z.fa, "class": z.class,
        "lat": round2(z.lat), "lon": round2(z.lon),
        "polys": z.polys.iter().map(|r| Value::Array(flat_ring(r))).collect::<Vec<_>>(),
    })).collect();
    let sea_edges_json: Vec<Value> = sea_edges.iter().map(|&(a, b)| {
        let km = haversine((sea_zones[a].lon, sea_zones[a].lat), (sea_zones[b].lon, sea_zones[b].lat)).round();
        json!([a, b, km])
    }).collect();
    let ports_edges: Vec<Value> = port_recs.iter().filter_map(|p| p.zone.map(|z| json!([p.pid, z]))).collect();
    let country_adj_json: Vec<Value> = country_adj.iter().map(|&(a, b)| json!([a, b])).collect();
    let graph = json!({
        "land": land_edges,
        "road": road_edges,
        "rail": rail_edges,
        "air": air_edges,
        "seaEdges": sea_edges_json,
        "portZones": ports_edges,
        "countryAdj": country_adj_json,
        "straits": straits_json,
        "hubs": hubs,
    });

    let points = json!({
        "cities": cities_json,
        "ports": ports_json,
        "airports": airports_json,
        "curated": curated_json,
    });

    let write_json = |name: &str, v: &Value| -> (usize, String) {
        let s = serde_json::to_string(v).unwrap();
        let path = PathBuf::from(&out_dir).join(name);
        fs::write(&path, s.as_bytes()).unwrap();
        let mut hasher = Sha256::new();
        hasher.update(s.as_bytes());
        (s.len(), hex::encode(hasher.finalize()))
    };
    let files: Vec<(&str, Value)> = vec![
        ("meta-base.json", meta_base),
        ("meta.json", meta),
        ("lod0.json", Value::Array(lod0)),
        ("lod1.json", Value::Array(lod1)),
        ("lod2.json", Value::Array(lod2)),
        ("graph.json", graph),
        ("seas.json", Value::Array(sea_zones.iter().map(|z| json!({
            "name": z.name, "fa": z.fa, "class": z.class, "lat": round2(z.lat), "lon": round2(z.lon),
            "polys": z.polys.iter().map(|r| Value::Array(flat_ring(r))).collect::<Vec<_>>(),
        })).collect())),
        ("roadslines.json", Value::Array(roads_json)),
        ("raillines.json", Value::Array(rail_json)),
        ("rivers.json", Value::Array(rivers_json)),
        ("points.json", points),
    ];
    let mut manifest_files: Vec<Value> = Vec::new();
    for (name, val) in files {
        let (bytes, sha) = write_json(name, &val);
        let comp = gzip_size(&fs::read(PathBuf::from(&out_dir).join(name)).unwrap());
        manifest_files.push(json!({"file": name, "bytes": bytes, "gzip": comp, "sha256": sha}));
        println!("{name}: {:.1} KB raw, {:.1} KB gz", bytes as f64 / 1024.0, comp as f64 / 1024.0);
    }
    let manifest = json!({
        "version": "1.0.0",
        "generated": "2026-12-30",
        "source": "Natural Earth 10m commit ca96624a56bd078437bca8184e78163e5039ad19",
        "files": manifest_files,
    });
    fs::write(PathBuf::from(&out_dir).join("manifest.json"), serde_json::to_string_pretty(&manifest).unwrap()).unwrap();
    println!("done: {} countries, {} provinces, {} cities, {} curated points", countries.len(), nprov, cities.len(), curated_json.len());
    let _ = total_country_pop;
    let _ = global_gdp;
    let _ = roads.len();
}

fn round4(x: f64) -> f64 { (x * 10000.0).round() / 10000.0 }
fn round2(x: f64) -> f64 { (x * 100.0).round() / 100.0 }

fn gzip_size(data: &[u8]) -> usize {
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;
    let mut enc = GzEncoder::new(Vec::new(), Compression::best());
    if enc.write_all(data).is_err() { return data.len(); }
    enc.finish().map(|v| v.len()).unwrap_or(data.len())
}
