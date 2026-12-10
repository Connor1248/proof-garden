"""Validate imported course data and the assets consumed by the study UI."""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import fitz


ROOT = Path(__file__).resolve().parents[1]


def fail(errors: list[str], message: str) -> None:
    errors.append(message)


def past_question_image_name(row: dict) -> str:
    safe_number = re.sub(r"[^A-Za-z0-9_-]+", "-", str(row.get("number", ""))).strip("-")
    paper_number = re.sub(r"[^A-Za-z0-9_-]+", "-", str(row.get("paperNumber") or "x")).strip("-")
    return f"{row.get('year')}-{safe_number}-paper{paper_number}-p{row.get('page')}.png"


def validate_course(course: dict, sections: dict, past_data: dict, errors: list[str], warnings: list[str]) -> dict:
    course_id = course.get("id", "<unknown>")
    data_file = ROOT / str(course.get("data", ""))
    if not data_file.exists():
        fail(errors, f"{course_id}: missing data file {data_file.name}")
        return {"id": course_id, "cards": 0, "pages": 0, "chapters": 0}
    try:
        data = json.loads(data_file.read_text(encoding="utf-8"))
    except Exception as exc:
        fail(errors, f"{course_id}: invalid JSON ({exc})")
        return {"id": course_id, "cards": 0, "pages": 0, "chapters": 0}
    meta = data.get("course", {})
    page_count = int(meta.get("pageCount", 0) or 0)
    source = ROOT / str(meta.get("source", "")).replace("/", "\\")
    if not source.exists():
        fail(errors, f"{course_id}: missing source {meta.get('source')}")
    else:
        try:
            actual_pages = len(fitz.open(source))
            if actual_pages != page_count:
                fail(errors, f"{course_id}: pageCount {page_count} != source pages {actual_pages}")
        except Exception as exc:
            fail(errors, f"{course_id}: cannot open source ({exc})")
    chapters = data.get("chapters") or []
    if not chapters:
        fail(errors, f"{course_id}: no chapters")
    seen_chapters = set()
    for chapter in chapters:
        chapter_id = chapter.get("id")
        start, end = chapter.get("range", [0, 0])
        if chapter_id in seen_chapters:
            fail(errors, f"{course_id}: duplicate chapter id {chapter_id}")
        seen_chapters.add(chapter_id)
        if not (1 <= start <= end <= page_count):
            fail(errors, f"{course_id}: invalid range for {chapter_id}: {chapter.get('range')}")
        pdf = ROOT / "assets" / "chapter-pdfs" / course_id / f"{chapter_id}.pdf"
        if not pdf.exists():
            fail(errors, f"{course_id}: missing chapter PDF {pdf.relative_to(ROOT)}")
    pages = data.get("pages") or []
    if len(pages) != page_count:
        fail(errors, f"{course_id}: {len(pages)} page records for {page_count} pages")
    for index, page in enumerate(pages, 1):
        if page.get("n") != index:
            fail(errors, f"{course_id}: page record {index} has n={page.get('n')}")
    all_cards = []
    for key in ("items", "examples", "methods", "derivations"):
        all_cards.extend(data.get(key) or [])
    card_ids = set()
    for card in all_cards:
        card_id = card.get("id")
        if card_id in card_ids:
            warnings.append(f"{course_id}: duplicate card id {card_id}")
        card_ids.add(card_id)
        page = int(card.get("page", 0) or 0)
        end_page = int(card.get("endPage", page) or page)
        if not (1 <= page <= end_page <= page_count):
            fail(errors, f"{course_id}: invalid card page range for {card_id}")
        if not card.get("statement") and not card.get("text"):
            warnings.append(f"{course_id}: empty card statement for {card_id}")
    typeset_dir = ROOT / "assets" / f"{course_id}-typeset"
    rendered = sum(1 for _ in typeset_dir.glob("page-*.html")) if typeset_dir.exists() else 0
    if rendered != page_count:
        fail(errors, f"{course_id}: {rendered} typeset pages for {page_count} pages")
    course_sections = sections.get("courses", {}).get(course_id)
    if not course_sections:
        fail(errors, f"{course_id}: missing chapter section map")
    else:
        for chapter in chapters:
            if chapter["id"] not in course_sections:
                fail(errors, f"{course_id}: section map missing {chapter['id']}")
    past_rows = past_data.get(course_id, [])
    past_pdf = ROOT / "assets" / "past-questions" / f"{course_id}.pdf"
    if past_rows and not past_pdf.exists():
        fail(errors, f"{course_id}: past-question rows exist but PDF is missing")
    missing_images = 0
    for row in past_rows:
        image = ROOT / "assets" / "past-question-images" / course_id / past_question_image_name(row)
        if not image.exists():
            missing_images += 1
    if missing_images:
        fail(errors, f"{course_id}: {missing_images} past-question images are missing")
    return {"id": course_id, "cards": len(all_cards), "pages": page_count, "chapters": len(chapters)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("course_ids", nargs="*", help="Course IDs to validate; omit to validate the catalog")
    parser.add_argument("--strict", action="store_true", help="Treat card-quality warnings as failures")
    args = parser.parse_args()
    courses = json.loads((ROOT / "courses.json").read_text(encoding="utf-8"))
    sections = json.loads((ROOT / "chapter-sections.json").read_text(encoding="utf-8"))
    past_data = json.loads((ROOT / "past-questions.json").read_text(encoding="utf-8"))
    selected = set(args.course_ids)
    errors: list[str] = []
    warnings: list[str] = []
    reports = []
    seen_ids = set()
    for course in courses:
        if course.get("id") in seen_ids:
            fail(errors, f"catalog: duplicate course id {course.get('id')}")
        seen_ids.add(course.get("id"))
        if not selected or course.get("id") in selected:
            reports.append(validate_course(course, sections, past_data, errors, warnings))
    if selected:
        known = {course.get("id") for course in courses}
        for course_id in sorted(selected - known):
            fail(errors, f"catalog: unknown course {course_id}")
    print(json.dumps({"courses": reports, "errors": errors, "warnings": warnings}, indent=2))
    raise SystemExit(1 if errors or (args.strict and warnings) else 0)


if __name__ == "__main__":
    main()
