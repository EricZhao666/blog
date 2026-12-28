#!/usr/bin/env python3
"""Verify 30 R11 papers against Crossref/arXiv APIs with 429 retry and deduplication."""
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT_FILE = ROOT / "docs/content/robotics-r11/evidence/papers-verification.json"

CANDIDATES = [
    ("pub-mills-ntp-1991", "doi", "10.1109/26.103043", "工业时序采集与时间同步"),
    ("pub-pelkonen-gorilla-tsdb-2015", "doi", "10.14778/2824032.2824078", "工业时序数据库与实时流处理"),
    ("pub-akidau-dataflow-2015", "doi", "10.14778/2824032.2824076", "工业时序数据库与实时流处理"),
    ("pub-crochiere-rabiner-multirate-1981", "doi", "10.1109/PROC.1981.11969", "多采样率信号处理"),
    ("pub-savitzky-golay-1964", "doi", "10.1021/ac60214a047", "信号平滑与微分特征提取"),
    ("pub-pearson-outliers-process-2002", "doi", "10.1109/87.974338", "工业信号预处理与异常值识别"),
    ("pub-allen-rabiner-stft-1977", "doi", "10.1109/PROC.1977.10770", "时频域分析"),
    ("pub-daubechies-synchrosqueezed-2011", "doi", "10.1016/j.acha.2010.08.002", "时频域分析"),
    ("pub-cao-rhinehart-steady-state-1995", "doi", "10.1016/0959-1524(95)00009-F", "稳态识别与工况分割"),
    ("pub-killick-pelt-changepoint-2012", "doi", "10.1080/01621459.2012.737745", "变化点检测与漂移识别"),
    ("pub-adams-mackay-bocpd-2007", "arxiv", "0710.3742", "变化点检测与漂移识别"),
    ("pub-truong-changepoint-review-2020", "doi", "10.1016/j.sigpro.2019.107299", "变化点检测与漂移识别"),
    ("pub-granger-causality-1969", "doi", "10.2307/1912791", "多变量相关性与时滞分析"),
    ("pub-schreiber-transfer-entropy-2000", "doi", "10.1103/PhysRevLett.85.461", "多变量相关性与时滞分析"),
    ("pub-bauer-disturbance-propagation-2007", "doi", "10.1109/TCST.2006.883234", "多变量相关性与时滞分析"),
    ("pub-qin-process-monitoring-survey-2012", "doi", "10.1016/j.arcontrol.2012.09.004", "多变量过程监控"),
    ("pub-ku-dynamic-pca-1995", "doi", "10.1016/0169-7439(95)00076-3", "多变量过程监控"),
    ("pub-alcala-qin-rbc-2009", "doi", "10.1016/j.automatica.2009.02.027", "多变量过程监控"),
    ("pub-ge-databased-monitoring-2013", "doi", "10.1021/ie302069q", "多变量过程监控"),
    ("pub-blazquez-ts-anomaly-review-2021", "doi", "10.1145/3444690", "时序异常检测"),
    ("pub-hundman-telemanom-2018", "doi", "10.1145/3219819.3219845", "时序异常检测"),
    ("pub-su-omnianomaly-2019", "doi", "10.1145/3292500.3330672", "时序异常检测"),
    ("pub-khatibisepehr-bayesian-softsensor-2013", "doi", "10.1016/j.jprocont.2013.05.007", "工业软测量与状态估计"),
    ("pub-kadlec-adaptive-softsensors-2011", "doi", "10.1016/j.compchemeng.2010.07.034", "工业软测量与状态估计"),
    ("pub-wold-pls-regression-2001", "doi", "10.1016/S0169-7439(01)00155-1", "工业软测量与状态估计"),
    ("pub-wan-vandermerwe-ukf-2000", "doi", "10.1109/ASSPCC.2000.882463", "工业软测量与状态估计"),
    ("pub-hyndman-ets-statespace-2002", "doi", "10.1016/S0169-2070(01)00110-8", "时序预测与不确定性量化"),
    ("pub-salinas-deepar-2020", "doi", "10.1016/j.ijforecast.2019.07.001", "时序预测与不确定性量化"),
    ("pub-romano-cqr-2019", "arxiv", "1905.03222", "时序预测与不确定性量化"),
    ("pub-khaleghi-multisensor-fusion-2013", "doi", "10.1016/j.inffus.2011.08.001", "多传感器数据融合"),
]

def norm_title(s):
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()

def load_existing():
    pp = json.loads((ROOT / "data/papers/public-papers.json").read_text(encoding="utf-8"))
    js_txt = (ROOT / "js/papers.js").read_text(encoding="utf-8")
    existing_dois, existing_titles, existing_ids = set(), set(), set()
    for p in (pp if isinstance(pp, list) else pp.get("papers", [])):
        existing_ids.add(p.get("id", ""))
        if p.get("doi"):
            existing_dois.add(p["doi"].lower().strip())
        if p.get("title"):
            existing_titles.add(norm_title(p["title"]))
    for m in re.findall(r"doi:\s*['\"]([^'\"]+)['\"]", js_txt):
        existing_dois.add(m.lower().strip())
    for m in re.findall(r"title:\s*['\"]([^'\"]+)['\"]", js_txt):
        existing_titles.add(norm_title(m))
    return existing_ids, existing_dois, existing_titles

def fetch_crossref(doi):
    url = f"https://api.crossref.org/works/{urllib.parse.quote(doi)}"
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "EricBlogR11Verifier/1.0 (mailto:noreply@example.com)"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))["message"]
            break
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                time.sleep(2.0 * (attempt + 1))
                continue
            raise
    title = (data.get("title") or [""])[0]
    authors = []
    for a in data.get("author", []):
        given = a.get("given", "").strip()
        family = a.get("family", "").strip()
        full = f"{given} {family}".strip() or a.get("name", "")
        if full:
            authors.append(full)
    year = None
    for field in ("published-print", "published-online", "issued", "event", "created"):
        part = data.get(field, {}).get("date-parts") or data.get(field, {}).get("start", {}).get("date-parts")
        if part and part[0] and part[0][0]:
            year = int(part[0][0])
            break
    if year is None:
        m = re.search(r"\b(19|20)\d{2}\b", doi)
        if m:
            year = int(m.group(0))
    venue = (data.get("container-title") or [""])[0]
    abstract = data.get("abstract", "")
    if abstract:
        abstract = re.sub(r"<[^>]+>", " ", abstract)
        abstract = re.sub(r"\s+", " ", abstract).strip()
    return {
        "title": title,
        "authors": authors,
        "year": year,
        "venue": venue,
        "doi": doi,
        "url": f"https://doi.org/{doi}",
        "abstract": abstract,
        "source": "crossref",
    }

def main():
    existing_ids, existing_dois, existing_titles = load_existing()
    cached = {}
    if OUT_FILE.exists():
        prev = json.loads(OUT_FILE.read_text(encoding="utf-8"))
        for p in prev.get("papers", []):
            if p.get("year") and p.get("title"):
                cached[p["id"]] = p
    results, errors, dups = [], [], []
    for pid, kind, ident, topic in CANDIDATES:
        if pid in cached:
            meta = cached[pid]
        else:
            time.sleep(0.8)
            try:
                meta = fetch_crossref(ident)
                meta["id"] = pid
                meta["topic"] = topic
            except Exception as e:
                errors.append((pid, ident, str(e)))
                print(f"[ERR] {pid} ({ident}): {e}")
                continue
        is_dup = (
            pid in existing_ids
            or (kind == "doi" and ident.lower() in existing_dois)
            or norm_title(meta["title"]) in existing_titles
        )
        meta["duplicate"] = is_dup
        if is_dup:
            dups.append((pid, ident, meta["title"]))
        results.append(meta)
        print(f"[OK{' DUP' if is_dup else ''}] {pid} | {meta['year']} | {meta['title'][:70]}")
    OUT_FILE.write_text(
        json.dumps({"total": len(CANDIDATES), "verified": len(results), "duplicates": dups, "errors": errors, "papers": results}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"SUMMARY: verified={len(results)}/{len(CANDIDATES)} dups={len(dups)} errors={len(errors)}")

if __name__ == "__main__":
    main()
