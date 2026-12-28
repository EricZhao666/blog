#!/usr/bin/env python3
"""Append verified 30 R11 papers to data/papers/public-papers.json, generate CSV register & BibTeX."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
VERIF = ROOT / "docs/content/robotics-r11/evidence/papers-verification.json"
PUBLIC_JSON = ROOT / "data/papers/public-papers.json"
CSV_OUT = ROOT / "docs/content/robotics-r11/CONTENT_R11_SOURCE_REGISTER.csv"
BIB_OUT = ROOT / "docs/content/robotics-r11/robotics_r11_papers.bib"

TITLE_SUBTITLE_FIX = {
    "pub-pelkonen-gorilla-tsdb-2015": "Gorilla: a fast, scalable, in-memory time series database",
    "pub-akidau-dataflow-2015": "The dataflow model: a practical approach to balancing correctness, latency, and cost in massive-scale, unbounded, out-of-order data processing",
}
YEAR_FIX = {
    "pub-wan-vandermerwe-ukf-2000": 2000,
}

def main():
    vdata = json.loads(VERIF.read_text(encoding="utf-8"))
    assert vdata["verified"] == 30 and not vdata["duplicates"] and not vdata["errors"], "Verification must be 30/30 clean"

    existing = json.loads(PUBLIC_JSON.read_text(encoding="utf-8"))
    existing_ids = {p["id"] for p in existing}

    new_entries = []
    for p in vdata["papers"]:
        pid = p["id"]
        title = TITLE_SUBTITLE_FIX.get(pid, p["title"])
        year = YEAR_FIX.get(pid, int(p["year"]))
        authors = ", ".join(p.get("authors") or [])
        venue = p.get("venue") or ""
        doi = p.get("doi") or ""
        arxiv_id = p.get("arxiv") or ""
        url = p.get("url") or (f"https://doi.org/{doi}" if doi else f"https://arxiv.org/abs/{arxiv_id}")
        abstract = (p.get("abstract") or "").strip()
        # Keep only open verified abstracts; never fabricate
        if len(abstract) > 600:
            abstract = abstract[:597].rstrip() + "..."
        ptype = "preprint" if arxiv_id and not doi else (
            "conferencePaper" if ("Proceedings" in venue or "KDD" in venue or "Symposium" in venue) else "journalArticle"
        )
        topic = p["topic"]
        entry = {
            "id": pid,
            "title": title,
            "authors": authors,
            "year": year,
            "date": f"{year}-01-01",
            "venue": venue,
            "abstract": abstract,
            "url": url,
            "doi": doi,
            "arxivId": arxiv_id,
            "type": ptype,
            "category": topic,
            "collections": [topic, "工业时序数据分析与过程诊断"],
            "retrievedAt": "2026-12-25",
        }
        new_entries.append(entry)
        if pid not in existing_ids:
            existing.append(entry)

    PUBLIC_JSON.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    with CSV_OUT.open("w", encoding="utf-8", newline="\n") as f:
        w = csv.writer(f)
        w.writerow(["id", "title", "authors", "year", "venue", "doi", "arxivId", "url", "category", "verification_source"])
        for e, p in zip(new_entries, vdata["papers"]):
            w.writerow([e["id"], e["title"], e["authors"], e["year"], e["venue"], e["doi"], e["arxivId"], e["url"], e["category"], p["source"]])

    bib_lines = []
    for e in new_entries:
        btype = "inproceedings" if e["type"] == "conferencePaper" else ("misc" if e["type"] == "preprint" else "article")
        key = e["id"].replace("-", "_")
        bib_lines.append(f"@{btype}{{{key},")
        bib_lines.append(f"  title = {{{e['title']}}},")
        bib_lines.append(f"  author = {{{e['authors']}}},")
        bib_lines.append(f"  year = {{{e['year']}}},")
        if e["venue"]:
            field = "booktitle" if btype == "inproceedings" else "journal"
            bib_lines.append(f"  {field} = {{{e['venue']}}},")
        if e["doi"]:
            bib_lines.append(f"  doi = {{{e['doi']}}},")
        if e["arxivId"]:
            bib_lines.append(f"  eprint = {{{e['arxivId']}}},")
            bib_lines.append("  archivePrefix = {arXiv},")
        bib_lines.append(f"  url = {{{e['url']}}}")
        bib_lines.append("}\n")
    BIB_OUT.write_text("\n".join(bib_lines), encoding="utf-8")

    print(f"PUBLIC_PAPERS_TOTAL: {len(existing)} (added {len(new_entries)})")

if __name__ == "__main__":
    main()
