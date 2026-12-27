"""Saves lodging near the mountains to .cache/lodging.json, from Overture Maps places on Amazon S3.

Reads only the small blocks of the dataset that cover a mountain. Needs: pip install pyarrow
"""
import json, math, os
from concurrent.futures import ThreadPoolExecutor

import pyarrow.fs as fs
import pyarrow.parquet as pq

BUCKET = "overturemaps-us-west-2"
COLUMNS = ["names.primary", "brand.names.primary", "basic_category", "taxonomy.primary", "confidence", "operating_status", "bbox.xmin", "bbox.ymin"]

options = {"anonymous": True, "region": "us-west-2"}
if os.environ.get("HTTPS_PROXY"):
    options["proxy_options"] = os.environ["HTTPS_PROXY"]
if os.environ.get("SSL_CERT_FILE"):
    options["tls_ca_file_path"] = os.environ["SSL_CERT_FILE"]
s3 = fs.S3FileSystem(**options)

mountains = json.load(open("data/mountains.json"))
# Tenth-of-a-degree squares within 50 miles of a mountain.
near = set()
for m in mountains:
    dlat, dlon = 50 / 69, 50 / (69 * math.cos(math.radians(m["lat"])))
    for y in range(math.floor((m["lat"] - dlat) * 10), math.floor((m["lat"] + dlat) * 10) + 1):
        for x in range(math.floor((m["lon"] - dlon) * 10), math.floor((m["lon"] + dlon) * 10) + 1):
            near.add((y, x))


def covers(w, s, e, n):
    if s > 72 or n < 25 or e < -180 or w > -50:
        return False
    return any((y, x) in near for y in range(math.floor(s * 10), math.floor(n * 10) + 1) for x in range(math.floor(w * 10), math.floor(e * 10) + 1))


def read(path):
    file = pq.ParquetFile(path, filesystem=s3, pre_buffer=True)
    meta = file.metadata
    index = {meta.row_group(0).column(i).path_in_schema: i for i in range(meta.num_columns)}
    groups = []
    for g in range(meta.num_row_groups):
        stat = lambda c: meta.row_group(g).column(index[c]).statistics
        if covers(stat("bbox.xmin").min, stat("bbox.ymin").min, stat("bbox.xmax").max, stat("bbox.ymax").max):
            groups.append(g)
    out = []
    for i in range(0, len(groups), 16):
        for r in file.read_row_groups(groups[i : i + 16], columns=COLUMNS).to_pylist():
            kind = f'{r["basic_category"]} {(r["taxonomy"] or {}).get("primary")}'
            if not any(k in kind for k in ("hotel", "motel", "lodging", "resort", "inn")):
                continue
            lat, lon = r["bbox"]["ymin"], r["bbox"]["xmin"]
            if (math.floor(lat * 10), math.floor(lon * 10)) not in near or not r["names"]:
                continue
            brand = ((r["brand"] or {}).get("names") or {}).get("primary")
            out.append({"name": r["names"]["primary"], "brand": brand, "kind": kind, "confidence": round(r["confidence"] or 0, 2),
                        "status": r["operating_status"], "lat": round(lat, 4), "lon": round(lon, 4)})
    return len(groups), out


releases = [f.path for f in s3.get_file_info(fs.FileSelector(f"{BUCKET}/release")) if f.type == fs.FileType.Directory]
latest = max(releases)
paths = [f.path for f in s3.get_file_info(fs.FileSelector(f"{latest}/theme=places/type=place")) if f.path.endswith(".parquet")]
with ThreadPoolExecutor(8) as pool:
    results = list(pool.map(read, paths))
rows = [r for _, found in results for r in found]
os.makedirs(".cache", exist_ok=True)
json.dump(rows, open(".cache/lodging.json", "w"))
print(f"{latest.split('/')[-1]}: {len(rows)} lodging places from {sum(n for n, _ in results)} blocks")
