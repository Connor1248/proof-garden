"""Import differently formatted IB course-note PDFs into the Proof Garden schema.

The older importers were written for a particular set of Part IA PDFs.  This
script is deliberately manifest-driven and defensive: it prefers a PDF's TOC,
falls back to numbered/typographic headings, keeps image-only pages visible,
and always emits the same chapter/page/card assets used by the app.

Usage:
    python scripts/import_course_notes.py --manifest course-import.manifest.json
    python scripts/import_course_notes.py --manifest course-import.manifest.json --dry-run
"""

from __future__ import annotations

import argparse
import html
import json
import re
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import fitz


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
DEFAULT_MANIFEST = ROOT / "course-import.manifest.json"

FORMAL_KINDS = {"Definition", "Theorem", "Lemma", "Proposition", "Corollary"}
CARD_KINDS = FORMAL_KINDS | {"Example", "Method", "Derivation"}
IGNORED_HEADINGS = {
    "contents", "table of contents", "preface", "introduction", "references",
    "bibliography", "index", "appendix", "acknowledgements", "contents page",
}
FOOTER_RE = re.compile(
    r"^\s*(?:\d+|page\s+\d+(?:\s+of\s+\d+)?|chapter\s+\d+.*|part\s+(?:ia|ib).*|mathematical tripos.*)\s*$",
    re.I,
)
MARKER_RE = re.compile(
    r"^\s*(?:(?:[•·*†]|\(?\d+(?:\.\d+)*[.)])\s*)?"
    r"(Definition|Theorem|Lemma|Proposition|Corollary|Example|Worked Example|"
    r"Method|Algorithm|Procedure|Derivation|Proof|Claim|Remark|Observation|Exercise)\b"
    r"(?:\s+([A-Za-z]?\d+(?:\.\d+)*))?\s*"
    r"(?:\(([^)]*)\))?\s*(?::|[-–—]|\.)?\s*(.*)$",
    re.I,
)
PROOF_RE = re.compile(r"^\s*Proof(?:\s+of\b|\s*\([^)]*\))?\s*[:.\-]?\s*(.*)$", re.I)
NUMBERED_HEADING_RE = re.compile(
    r"^\s*(?:(?:chapter|unit|part)\s+)?(\d+)(?:\.\s*|\s+)([A-Z][^.!?]{2,100})\s*$",
    re.I,
)
CHAPTER_HEADING_RE = re.compile(
    r"^\s*((?:chapter|unit|part)\s+(?:[IVX]+|\d+)(?:\s*[:.-]\s*|\s+).{2,100})\s*$",
    re.I,
)


@dataclass(frozen=True)
class Marker:
    index: int
    page: int
    line: int
    kind: str
    number: str
    named: str
    remainder: str


def slug(text: str) -> str:
    value = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return value or "section"


def compact(text: str) -> str:
    lines: list[str] = []
    for raw in text.replace("\f", "\n").splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if line and not FOOTER_RE.match(line):
            lines.append(line)
    return " ".join(lines).strip()


def blocks(text: str) -> list[dict]:
    text = compact(text)
    return [{"kind": "paragraph", "parts": [{"kind": "text", "text": text}]}] if text else []


def page_text(page: fitz.Page) -> str:
    text = page.get_text("text") or ""
    if text.strip():
        return text
    # Some PDFs expose text only through block extraction.  This is also a
    # useful fallback for unusual encodings and multi-column transcripts.
    block_rows = []
    for block in page.get_text("blocks") or []:
        if len(block) >= 5 and block[4].strip():
            block_rows.append((block[1], block[0], block[4]))
    block_rows.sort(key=lambda row: (row[0], row[1]))
    return "".join(row[2] for row in block_rows)


def text_lines(page: fitz.Page) -> list[str]:
    return page_text(page).replace("\f", "\n").splitlines()


def source_path(entry: dict, manifest_path: Path) -> Path:
    raw = entry.get("source") or entry.get("notes") or entry.get("file")
    if not raw:
        raise ValueError(f"Course {entry.get('id', '<unnamed>')} has no source/notes/file path")
    candidate = Path(raw)
    options = [candidate]
    if not candidate.is_absolute():
        options.extend([manifest_path.parent / candidate, ROOT / candidate])
        folder = entry.get("folder")
        if folder:
            folder_path = Path(folder)
            if not folder_path.is_absolute():
                folder_path = manifest_path.parent / folder_path
            options.append(folder_path / candidate)
    for option in options:
        if option.exists() and option.is_file():
            return option.resolve()
    raise FileNotFoundError(f"Could not find source PDF for {entry.get('id')}: {raw}")


def clean_heading(title: str) -> str:
    return re.sub(r"\s+", " ", title.replace("\u00a0", " ")).strip(" .:-–—")


def valid_heading(title: str) -> bool:
    value = clean_heading(title)
    lower = value.lower()
    if not value or lower in IGNORED_HEADINGS or FOOTER_RE.match(value):
        return False
    if len(value) < 3 or len(value) > 120 or len(value.split()) > 18:
        return False
    if value.count("=") or value.count(";") > 1:
        return False
    return True


def toc_entries(doc: fitz.Document) -> list[tuple[int, str, int]]:
    result = []
    for row in doc.get_toc() or []:
        if len(row) < 3:
            continue
        level, title, page = int(row[0]), clean_heading(str(row[1])), int(row[2])
        if 1 <= page <= len(doc) and valid_heading(title):
            result.append((level, title, page))
    return result


def toc_chapters(doc: fitz.Document, toc: list[tuple[int, str, int]]) -> list[tuple[str, int]]:
    if not toc:
        return []
    minimum = min(level for level, _, _ in toc)
    candidates = [(title, page) for level, title, page in toc if level == minimum]
    # A flat PDF outline often puts sections and chapters at the same level.
    # Keep the broadest entries, but do not create dozens of one-page chapters.
    deduped: list[tuple[str, int]] = []
    seen: set[tuple[str, int]] = set()
    for title, page in candidates:
        key = (title.lower(), page)
        if key not in seen:
            seen.add(key)
            deduped.append((title, page))
    return deduped if len(deduped) >= 2 else []


def visual_heading_candidates(doc: fitz.Document) -> list[tuple[str, int]]:
    candidates: list[tuple[str, int]] = []
    for page_no, page in enumerate(doc, 1):
        lines = [clean_heading(line) for line in text_lines(page)]
        for line in lines[:24]:
            if not valid_heading(line):
                continue
            match = CHAPTER_HEADING_RE.match(line) or NUMBERED_HEADING_RE.match(line)
            if match:
                title = clean_heading(line)
                if len(title.split()) >= 2:
                    candidates.append((title, page))
    # If numbering is absent, use the first visually prominent short line on a
    # content page.  Font size/boldness is more reliable than all-caps alone.
    if len(candidates) < 2:
        for page_no, page in enumerate(doc, 1):
            for block in page.get_text("dict").get("blocks", []):
                if block.get("type") != 0:
                    continue
                lines = block.get("lines", [])
                if len(lines) != 1:
                    continue
                line = clean_heading(" ".join(span.get("text", "") for span in lines[0].get("spans", [])))
                if not valid_heading(line) or len(line.split()) > 10:
                    continue
                span = (lines[0].get("spans") or [{}])[0]
                flags = int(span.get("flags", 0) or 0)
                size = float(span.get("size", 0) or 0)
                if flags & 16 or size >= 15:
                    candidates.append((line, page_no))
    deduped: list[tuple[str, int]] = []
    seen_pages: set[int] = set()
    for title, page in candidates:
        if page in seen_pages:
            continue
        seen_pages.add(page)
        deduped.append((title, page))
    return deduped


def make_chapters(doc: fitz.Document, title: str, toc: list[tuple[int, str, int]]) -> list[dict]:
    starts = toc_chapters(doc, toc) or visual_heading_candidates(doc)
    if not starts:
        starts = [(title, 1)]
    starts = sorted({(clean_heading(name), max(1, min(page, len(doc)))) for name, page in starts}, key=lambda row: row[1])
    # A heading detector can pick several headings from one page.  Keep the
    # first title on that page to prevent empty/one-page chapters.
    unique: list[tuple[str, int]] = []
    for name, page in starts:
        if unique and page == unique[-1][1]:
            continue
        unique.append((name, page))
    chapters = []
    used_ids: dict[str, int] = {}
    for index, (name, start) in enumerate(unique):
        end = unique[index + 1][1] - 1 if index + 1 < len(unique) else len(doc)
        if end < start:
            continue
        base = slug(name)
        used_ids[base] = used_ids.get(base, 0) + 1
        chapter_id = base if used_ids[base] == 1 else f"{base}-{used_ids[base]}"
        chapters.append({"id": chapter_id, "name": name, "range": [start, end], "short": name})
    return chapters or [{"id": slug(title), "name": title, "range": [1, len(doc)], "short": title}]


def chapter_for_page(chapters: list[dict], page: int) -> dict:
    return next((chapter for chapter in chapters if chapter["range"][0] <= page <= chapter["range"][1]), chapters[0])


def section_entries(doc: fitz.Document, chapters: list[dict], toc: list[tuple[int, str, int]]) -> list[dict]:
    result = []
    seen: set[tuple[int, str]] = set()
    for level, title, page in toc:
        chapter = chapter_for_page(chapters, page)
        if page < chapter["range"][0] or page > chapter["range"][1] or level <= 0:
            continue
        key = (page, title.lower())
        if key in seen:
            continue
        seen.add(key)
        result.append({"level": min(3, max(2, level)), "title": title, "sourcePage": page, "localPage": page - chapter["range"][0] + 1})
    if not result:
        for page_no, page in enumerate(doc, 1):
            chapter = chapter_for_page(chapters, page_no)
            lines = text_lines(page)
            for line in lines[:18]:
                value = clean_heading(line)
                if not valid_heading(value):
                    continue
                if NUMBERED_HEADING_RE.match(value) or CHAPTER_HEADING_RE.match(value):
                    result.append({"level": 2, "title": value, "sourcePage": page_no, "localPage": page_no - chapter["range"][0] + 1})
                    break
    for row in result:
        row["id"] = f"sec-p{row['sourcePage']}-l{row['level']}-{slug(row['title'])}"
    return result


def nearest_context(sections: list[dict], chapters: list[dict], page: int) -> str:
    candidates = [row for row in sections if row["sourcePage"] <= page]
    if candidates:
        return candidates[-1]["title"]
    return chapter_for_page(chapters, page)["name"]


def marker_events(doc: fitz.Document) -> tuple[list[str], list[Marker]]:
    records: list[str] = []
    positions: list[tuple[int, int]] = []
    for page_no, page in enumerate(doc, 1):
        lines = text_lines(page)
        for line_no, raw in enumerate(lines):
            records.append(raw)
            positions.append((page_no, line_no))
    markers: list[Marker] = []
    record_index = 0
    for page_no, page in enumerate(doc, 1):
        for line_no, raw in enumerate(text_lines(page)):
            value = re.sub(r"\s+", " ", raw).strip()
            match = MARKER_RE.match(value)
            if match:
                raw_kind, number, named, remainder = match.groups()
                kind_text = raw_kind.title()
                kind = "Example" if kind_text == "Worked Example" else kind_text
                if kind in {"Algorithm", "Procedure"}:
                    kind = "Method"
                markers.append(Marker(record_index, page_no, line_no, kind, number or "", (named or "").strip(), (remainder or "").strip()))
            record_index += 1
    return records, markers


def marker_cards(doc: fitz.Document, chapters: list[dict], sections: list[dict]) -> list[dict]:
    records, markers = marker_events(doc)
    cards: list[dict] = []
    card_index = 0
    content_start = chapters[0]["range"][0] if chapters else 1
    for index, marker in enumerate(markers):
        if marker.page < content_start:
            continue
        if marker.kind == "Proof":
            continue
        card_index += 1
        next_marker = markers[index + 1] if index + 1 < len(markers) else None
        stop = next_marker.index if next_marker else min(len(records), marker.index + 600)
        statement_lines = []
        if marker.remainder:
            statement_lines.append(marker.remainder)
        statement_lines.extend(records[marker.index + 1:stop])
        proof = ""
        proof_index = next((j for j in range(index + 1, len(markers)) if markers[j].index < stop + 1 and markers[j].kind == "Proof"), None)
        if proof_index is not None:
            proof_marker = markers[proof_index]
            statement_stop = proof_marker.index
            statement_lines = []
            if marker.remainder:
                statement_lines.append(marker.remainder)
            statement_lines.extend(records[marker.index + 1:statement_stop])
            proof_stop = markers[proof_index + 1].index if proof_index + 1 < len(markers) else stop
            proof_lines = []
            if proof_marker.remainder:
                proof_lines.append(proof_marker.remainder)
            proof_lines.extend(records[proof_marker.index + 1:proof_stop])
            proof = compact("\n".join(proof_lines))
            end_page = markers[proof_index + 1].page - 1 if proof_index + 1 < len(markers) else doc.page_count
        else:
            end_page = next_marker.page - 1 if next_marker else min(doc.page_count, marker.page + 5)
        statement = compact("\n".join(statement_lines))
        chapter = chapter_for_page(chapters, marker.page)
        context = nearest_context(sections, chapters, marker.page)
        label = marker.named or context
        title = marker.named or f"{marker.kind} about {context}"
        if not statement:
            statement = f"{marker.kind} concerning {context}. See the source page for the full statement."
        if marker.kind in FORMAL_KINDS:
            cue = f"What does this {marker.kind.lower()} about {context} state, and which hypotheses does it require?"
        elif marker.kind == "Method":
            cue = f"What is the method in “{title}”, and when should it be used?"
        elif marker.kind == "Derivation":
            cue = f"Can you reproduce the derivation in “{title}” and explain each step?"
        else:
            cue = f"Can you work through the example “{title}” without looking at the notes?"
        ident = f"note-{chapter['id']}-{marker.kind.lower()}-{slug(marker.number or str(card_index))}-{slug(label)}"
        cards.append({
            "id": ident,
            "kind": marker.kind,
            "number": marker.number or str(card_index),
            "title": title,
            "page": marker.page,
            "endPage": max(marker.page, min(doc.page_count, end_page)),
            "text": statement,
            "recallCue": cue,
            "statement": statement,
            "statementBlocks": blocks(statement),
            "blocks": blocks(statement),
            "proof": proof,
            "proofBlocks": blocks(proof),
            "proofNote": "Source proof extracted from the notes." if proof else "Use the source page for the full derivation or proof.",
        })
    return cards


def fallback_section_cards(doc: fitz.Document, chapters: list[dict], sections: list[dict], existing: list[dict]) -> list[dict]:
    cards = list(existing)
    covered = {(card.get("page"), slug(card.get("title", ""))) for card in cards}
    for index, section in enumerate(sections, 1):
        title = section["title"]
        if title.lower() in IGNORED_HEADINGS or any(page == section["sourcePage"] and (slug(title) in key or key in slug(title)) for page, key in covered):
            continue
        page = doc[section["sourcePage"] - 1]
        statement = compact(page_text(page))[:1800]
        if not statement:
            continue
        kind = "Method" if re.search(r"\b(method|algorithm|procedure|technique)\b", title, re.I) else "Example" if re.search(r"\b(example|application)\b", title, re.I) else "Definition" if re.search(r"\b(definition|axiom)\b", title, re.I) else "Example"
        chapter = chapter_for_page(chapters, section["sourcePage"])
        card = {
            "id": f"section-{chapter['id']}-{slug(title)}-{index}",
            "kind": kind,
            "number": str(index),
            "title": title,
            "page": section["sourcePage"],
            "endPage": section["sourcePage"],
            "text": statement,
            "recallCue": f"What is the main idea, result, or technique in “{title}”?",
            "statement": statement,
            "statementBlocks": blocks(statement),
            "blocks": blocks(statement),
            "proof": "",
            "proofBlocks": [],
            "proofNote": "Use the source page for the full derivation or proof.",
        }
        cards.append(card)
        covered.add((section["sourcePage"], slug(title)))
    return cards


def positioned_page_html(title: str, page_no: int, page: fitz.Page) -> str:
    width, height = page.rect.width, page.rect.height
    runs = []
    for block in page.get_text("dict").get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            for span in line.get("spans", []):
                text = span.get("text", "")
                if not text:
                    continue
                x0, y0, x1, _ = span.get("bbox", (0, 0, 0, 0))
                flags = int(span.get("flags", 0) or 0)
                color = int(span.get("color", 0) or 0)
                rgb = f"#{(color >> 16) & 255:02x}{(color >> 8) & 255:02x}{color & 255:02x}"
                weight = 700 if flags & 16 else 400
                style = "italic" if flags & 2 else "normal"
                runs.append(
                    f'<span class="run" data-width="{x1 - x0:.3f}" style="left:{x0:.3f}pt;top:{y0:.3f}pt;'
                    f'font-size:{float(span.get("size", 10) or 10):.3f}pt;font-weight:{weight};font-style:{style};color:{rgb}">'
                    f"{html.escape(text)}</span>"
                )
    if not runs:
        text = html.escape(page_text(page)).replace("\n", "<br>")
        return f"<!doctype html><meta charset=\"utf-8\"><style>body{{margin:32px 42px;color:#20251f;background:#fffefa;font:16px/1.65 Georgia,serif}}</style><div>{html.escape(title)} · source page {page_no}</div><div>{text}</div><script>parent.postMessage({{type:'pg-page-size',height:document.body.scrollHeight}},location.origin)</script>"
    return (
        '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'
        '*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#171713}body{overflow:hidden;font-family:Georgia,"Times New Roman",serif}'
        f'#page0{{position:relative;width:{width:.2f}pt;height:{height:.2f}pt;background:#fff;transform-origin:top left}}'
        '#page0 .run{position:absolute;display:inline-block;white-space:pre;line-height:1;font-family:Georgia,"Times New Roman",serif;transform-origin:left top}'
        '</style></head><body>'
        f'<div id="page0" data-title="{html.escape(title)}" data-page="{page_no}" style="width:{width:.2f}pt;height:{height:.2f}pt">'
        + "".join(runs)
        + f'</div><script>const pw={width:.2f},ph={height:.2f},page=document.getElementById("page0");function fit(){{const scale=Math.min(1,innerWidth/(pw*96/72));page.style.marginLeft=((innerWidth-pw*96/72*scale)/2/scale)+"px";page.style.transform="scale("+scale+")";document.body.style.height=(ph*96/72*scale)+"px";parent.postMessage({{type:"pg-page-size",height:ph*96/72*scale+12}},location.origin)}}function space(){{for(const r of page.querySelectorAll(".run")){{const natural=r.getBoundingClientRect().width;const target=Number(r.dataset.width)*96/72;if(natural>0)r.style.transform="translateY(-0.12em) scaleX("+(target/natural)+")"}}fit()}}addEventListener("load",space);addEventListener("resize",fit);</script></body></html>'
    )


def write_chapter_pdf(doc: fitz.Document, path: Path, start: int, end: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    output = fitz.open()
    output.insert_pdf(doc, from_page=start - 1, to_page=end - 1)
    output.save(path)
    output.close()


def title_terms(title: str) -> list[str]:
    ignored = {"the", "and", "of", "for", "with", "from", "into", "in", "on", "to", "as", "a", "an", "is", "by", "or"}
    terms = [word for word in re.findall(r"[a-z]{4,}", title.lower()) if word not in ignored]
    terms.extend(word[:-1] for word in terms if word.endswith("s") and len(word) > 5)
    return list(dict.fromkeys(terms))


def parse_sheet_questions(source: Path) -> list[tuple[str, str]]:
    """Extract numbered problem prompts from sheets with varied typography."""
    doc = fitz.open(source)
    lines = []
    for page in doc:
        lines.extend((line.strip() for line in page_text(page).splitlines()))
    doc.close()
    starts: list[tuple[int, str, str]] = []
    last_question_number = 0
    for index, line in enumerate(lines):
        if not line:
            continue
        match = re.match(r"^(?:question\s*)?[*∗†⋆]?\s*(\d{1,2}[a-z]?)\s*[.)]\s*(.*)$", line, re.I)
        if not match:
            match = re.match(r"^question\s+(\d{1,2}[a-z]?)\s*(.*)$", line, re.I)
        if not match:
            # Do not treat isolated numerals as question starts.  In formula-
            # heavy sheets those are frequently subscripts, limits, or page
            # fragments; a real question heading is expected to carry a dot,
            # bracket, or explicit “Question” label.
            continue
        number = match.group(1)
        numeric_number = int(re.match(r"\d+", number).group())
        # Formula fragments such as “0.95” and “4)” can look like headings
        # after PDF line wrapping.  Question sheets normally increase their
        # top-level numbers, so reject non-positive or out-of-order matches.
        if numeric_number <= 0 or numeric_number <= last_question_number:
            continue
        last_question_number = numeric_number
        starts.append((index, number, match.group(2)))
    questions = []
    for position, (index, number, remainder) in enumerate(starts):
        stop = starts[position + 1][0] if position + 1 < len(starts) else len(lines)
        body = ([remainder] if remainder else []) + lines[index + 1:stop]
        prompt = compact("\n".join(body))
        if prompt and len(prompt) >= 8:
            questions.append((number, prompt))
    return questions


def sheet_question_rows(source: Path, chapters: list[dict], cards: list[dict], profile: str) -> list[dict]:
    formal_cards = cards
    rows = []
    for index, (number, prompt) in enumerate(parse_sheet_questions(source), 1):
        lower = prompt.lower()
        scored = []
        for chapter in chapters:
            score = sum(1 for term in title_terms(chapter["name"]) if re.search(rf"\b{re.escape(term)}\b", lower))
            scored.append((score, chapter))
        chosen = [chapter for score, chapter in sorted(scored, key=lambda row: row[0], reverse=True) if score > 0][:3]
        if not chosen:
            chosen = [chapters[0]] if chapters else []
        hints = []
        relevant = []
        for card in formal_cards:
            card_terms = title_terms(card.get("title", "")) + title_terms(card.get("recallCue", ""))
            score = sum(1 for term in set(card_terms) if re.search(rf"\b{re.escape(term)}\b", lower))
            owner = chapter_for_page(chapters, int(card.get("page", 0) or chosen[0]["range"][0])) if chapters else None
            if owner and owner["id"] in {chapter["id"] for chapter in chosen} and score:
                relevant.append((score, card))
        for _, card in sorted(relevant, key=lambda row: (-row[0], int(row[1].get("page", 0) or 0)))[:4]:
            prefix = {"Definition": "Definition", "Theorem": "Theorem/result", "Lemma": "Lemma", "Proposition": "Proposition", "Corollary": "Corollary", "Method": "Method", "Example": "Worked example", "Derivation": "Derivation"}.get(card.get("kind"), card.get("kind", "Result"))
            hints.append(f"{prefix}: {card.get('title') or card.get('recallCue') }.")
        if not hints:
            hints.append(f"Review the definitions, results, and methods in {chosen[0]['name'] if chosen else 'the linked chapter'}.")
        if profile in {"applied", "methods"}:
            hints.append("Set out the governing equation, choose the relevant method, and check assumptions or units.")
        else:
            hints.append("State the relevant definitions precisely before starting, then identify the hypotheses you use.")
        rows.append({"id": f"q-{index}", "number": number, "requiredChapters": [chapter["id"] for chapter in chosen], "hints": list(dict.fromkeys(hints))[:5], "prompt": prompt})
    return rows


def copy_optional_sheets(entry: dict, course_id: str, manifest_path: Path, chapters: list[dict], cards: list[dict], dry_run: bool) -> None:
    sheets = entry.get("sheets") or []
    if not sheets:
        return
    example_path = ROOT / "example-sheets.json"
    data = json.loads(example_path.read_text(encoding="utf-8")) if example_path.exists() else {"schemaVersion": 1, "courses": {}}
    data.setdefault("courses", {})
    output_rows = []
    for index, raw in enumerate(sheets, 1):
        source = source_path({"source": raw} if isinstance(raw, str) else raw, manifest_path)
        target = ASSETS / "example-sheets" / course_id / f"{slug(source.stem)}.pdf"
        if not dry_run:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
        with fitz.open(source) as sheet_doc:
            page_count = len(sheet_doc)
        output_rows.append({"id": slug(source.stem), "title": source.stem, "source": f"assets/example-sheets/{course_id}/{target.name}", "pageCount": page_count, "questions": sheet_question_rows(source, chapters, cards, entry.get("profile", "pure"))})
    if not dry_run:
        data["courses"][course_id] = {"title": entry["title"], "sheets": output_rows}
        example_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def import_course(entry: dict, manifest_path: Path, dry_run: bool, replace: bool) -> dict:
    course_id = str(entry["id"])
    title = str(entry.get("title") or course_id.replace("-", " ").title())
    source = source_path(entry, manifest_path)
    doc = fitz.open(source)
    toc = toc_entries(doc)
    chapters = make_chapters(doc, title, toc)
    sections = section_entries(doc, chapters, toc)
    cards = marker_cards(doc, chapters, sections)
    cards = fallback_section_cards(doc, chapters, sections, cards)
    items = [card for card in cards if card["kind"] in FORMAL_KINDS or card["kind"] not in {"Example", "Method", "Derivation"}]
    examples = [card for card in cards if card["kind"] == "Example"]
    methods = [card for card in cards if card["kind"] == "Method"]
    derivations = [card for card in cards if card["kind"] == "Derivation"]
    output = {
        "course": {
            "title": title,
            "code": entry.get("code", "1B"),
            "source": f"assets/{course_id}.pdf",
            "pageCount": len(doc),
            "reviewProfile": entry.get("profile", "pure"),
            "courseStyle": entry.get("style", entry.get("profile", "pure")),
        },
        "chapters": chapters,
        "pages": [],
        "items": items,
        "examples": examples,
        "methods": methods,
        "derivations": derivations,
        "typeset": {"engine": "positioned PDF transcript", "rendered": len(doc), "errors": 0},
    }
    for page_no, page in enumerate(doc, 1):
        chapter = chapter_for_page(chapters, page_no)
        text = page_text(page)
        output["pages"].append({"n": page_no, "chapter": chapter["id"] if chapter["range"][0] <= page_no else "front", "text": text, "blocks": blocks(text), "imageOnly": not bool(text.strip())})
    if not dry_run:
        destination = ASSETS / f"{course_id}.pdf"
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.exists() and not replace:
            raise FileExistsError(f"{destination} exists; rerun with --replace to update it")
        shutil.copy2(source, destination)
        typeset_dir = ASSETS / f"{course_id}-typeset"
        typeset_dir.mkdir(parents=True, exist_ok=True)
        for page_no, page in enumerate(doc, 1):
            (typeset_dir / f"page-{page_no}.html").write_text(positioned_page_html(title, page_no, page), encoding="utf-8")
        chapter_dir = ASSETS / "chapter-pdfs" / course_id
        for chapter in chapters:
            write_chapter_pdf(doc, chapter_dir / f"{chapter['id']}.pdf", *chapter["range"])
        (ROOT / f"{course_id}.json").write_text(json.dumps(output, ensure_ascii=False), encoding="utf-8")
        courses_path = ROOT / "courses.json"
        courses = json.loads(courses_path.read_text(encoding="utf-8"))
        courses = [row for row in courses if row.get("id") != course_id]
        courses.append({"id": course_id, "title": title, "code": entry.get("code", "1B"), "data": f"{course_id}.json"})
        courses_path.write_text(json.dumps(courses, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        sections_path = ROOT / "chapter-sections.json"
        section_data = json.loads(sections_path.read_text(encoding="utf-8"))
        section_data.setdefault("courses", {})
        chapter_map = {}
        by_chapter = {chapter["id"]: [] for chapter in chapters}
        for section in sections:
            owner = chapter_for_page(chapters, section["sourcePage"])
            by_chapter[owner["id"]].append(section)
        for chapter in chapters:
            chapter_map[chapter["id"]] = {
                "title": chapter["name"],
                "sourceRange": chapter["range"],
                "pdf": f"assets/chapter-pdfs/{course_id}/{chapter['id']}.pdf",
                "pageCount": chapter["range"][1] - chapter["range"][0] + 1,
                "sections": by_chapter[chapter["id"]] or [{"level": 1, "title": chapter["name"], "sourcePage": chapter["range"][0], "localPage": 1, "id": f"{chapter['id']}-contents"}],
            }
        section_data["courses"][course_id] = {"title": title, **chapter_map}
        sections_path.write_text(json.dumps(section_data, ensure_ascii=False), encoding="utf-8")
        copy_optional_sheets(entry, course_id, manifest_path, chapters, cards, dry_run=False)
    doc.close()
    return {"id": course_id, "title": title, "pages": len(output["pages"]), "chapters": len(chapters), "cards": len(cards), "imageOnlyPages": sum(1 for page in output["pages"] if page["imageOnly"]), "dryRun": dry_run}


def load_manifest(path: Path) -> list[dict]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    entries = raw.get("courses", raw) if isinstance(raw, dict) else raw
    if not isinstance(entries, list) or not entries:
        raise ValueError("Manifest must contain a non-empty courses array")
    return entries


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--dry-run", action="store_true", help="Parse and report without writing site assets")
    parser.add_argument("--replace", action="store_true", help="Allow replacing existing course PDFs/data")
    args = parser.parse_args()
    manifest = args.manifest.resolve()
    reports = [import_course(entry, manifest, args.dry_run, args.replace) for entry in load_manifest(manifest)]
    print(json.dumps(reports, indent=2))


if __name__ == "__main__":
    main()
