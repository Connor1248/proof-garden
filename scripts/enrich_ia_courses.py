"""Bring the Part IA course data up to the same study depth as the Part IB data.

The importer which created the Part IA course files deliberately started with a
lightweight table of contents.  This pass keeps those stable card ids, but adds
the detailed section map, extracts the labelled results/examples from the
source PDFs, and replaces generic example-sheet hints with question-specific
chapter/result/method suggestions.
"""

from __future__ import annotations

import json
import html
import re
from pathlib import Path
from typing import Iterable

import fitz

ROOT = Path(__file__).resolve().parents[1]
IA_COURSES = [
    "analysis-i",
    "differential-equations",
    "dynamics-relativity",
    "groups",
    "numbers-sets",
    "probability",
    "vector-calculus",
    "vectors-matrices",
]

MARKER_RE = re.compile(
    r"^\s*(Definition|Theorem|Lemma|Proposition|Corollary|Example)\b"
    r"(?:\s+([0-9]+(?:\.[0-9]+)*))?\s*"
    r"(?:\(([^)]*)\))?\s*:?[ \t]*$",
    re.I,
)
PROOF_RE = re.compile(r"^\s*Proof(?:\s*\([^)]*\))?\s*\.?\s*$", re.I)
FOOTER_RE = re.compile(r"^\s*(?:\d+|Chapter\s+\d+.*|Part\s+IA.*|Mathematical Tripos.*)\s*$", re.I)


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def compact(text: str) -> str:
    """Make PDF extraction readable without pretending it is TeX."""
    lines = []
    for raw in text.splitlines():
        line = re.sub(r"\s+", " ", raw).strip()
        if not line or FOOTER_RE.match(line):
            continue
        lines.append(line)
    return " ".join(lines).strip()


def blocks(text: str) -> list[dict]:
    return [{"kind": "paragraph", "parts": [{"kind": "text", "text": text}]}] if text else []


def make_positioned_typeset_html(title: str, page: fitz.Page) -> str:
    """Recreate the PDF page as positioned, selectable text.

    The Part IB transcript pages use this approach.  It preserves subscripts,
    superscripts, spacing, and the original page geometry far better than a
    line-by-line text dump, while remaining searchable and selectable in the
    browser.
    """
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
                    f'<span class="run" data-width="{x1 - x0:.3f}" '
                    f'style="left:{x0:.3f}pt;top:{y0:.3f}pt;font-size:{span.get("size", 10):.3f}pt;'
                    f'font-weight:{weight};font-style:{style};color:{rgb}">{html.escape(text)}</span>'
                )
    return (
        '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" '
        'content="width=device-width,initial-scale=1"><style>'
        '*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#171713}'
        'body{overflow:hidden;font-family:Georgia,"Times New Roman",serif}'
        f'#page0{{position:relative;width:{width:.2f}pt;height:{height:.2f}pt;background:#fff;transform-origin:top left}}'
        '#page0 .run{position:absolute;display:inline-block;white-space:pre;line-height:1;'
        'font-family:Georgia,"Times New Roman",serif;transform-origin:left top}'
        '</style></head><body>'
        f'<div id="page0" data-title="{html.escape(title)}" style="width:{width:.2f}pt;height:{height:.2f}pt">'
        + "".join(runs)
        + f'</div><script>const pw={width:.2f},ph={height:.2f},page=document.getElementById("page0");'
        'function fit(){const scale=Math.min(1,innerWidth/(pw*96/72));page.style.marginLeft='
        '((innerWidth-pw*96/72*scale)/2/scale)+"px";page.style.transform="scale("+scale+")";'
        'document.body.style.height=(ph*96/72*scale)+"px";parent.postMessage({type:"pg-page-size",height:ph*96/72*scale+12},location.origin)}'
        'function space(){for(const r of page.querySelectorAll(".run")){const natural=r.getBoundingClientRect().width;'
        'const target=Number(r.dataset.width)*96/72;if(natural>0)r.style.transform="translateY(-0.12em) scaleX("+(target/natural)+")"}fit()}'
        'addEventListener("load",space);addEventListener("resize",fit);</script></body></html>'
    )


def chapter_for_page(chapters: list[dict], page: int) -> dict:
    return next((ch for ch in chapters if ch["range"][0] <= page <= ch["range"][1]), chapters[0])


def toc_sections(doc: fitz.Document, chapter: dict) -> list[dict]:
    start, end = chapter["range"]
    seen: dict[str, int] = {}
    result = []
    for level, title, page in doc.get_toc():
        if level < 2 or not (start <= page <= end):
            continue
        key = f"{page}:{level}:{title.strip()}"
        seen[key] = seen.get(key, 0) + 1
        suffix = f"-{seen[key]}" if seen[key] > 1 else ""
        result.append(
            {
                "level": level,
                "title": title.strip(),
                "sourcePage": page,
                "localPage": page - start + 1,
                "id": f"sec-p{page}-l{level}-{slug(title)}{suffix}",
            }
        )
    if not result:
        result.append(
            {
                "level": 1,
                "title": chapter["name"],
                "sourcePage": start,
                "localPage": 1,
                "id": f"{chapter['id']}-contents",
            }
        )
    return result


def nearest_context(doc: fitz.Document, page: int, chapter: dict) -> str:
    candidates = [
        (level, title.strip(), source_page)
        for level, title, source_page in doc.get_toc()
        if level >= 2 and chapter["range"][0] <= source_page <= page
    ]
    if not candidates:
        return chapter["name"]
    # Prefer the most recent, deepest heading: it is usually the subject of an
    # unnamed result such as “Theorem 2.4”.
    deepest = max(item[0] for item in candidates)
    return next(item[1] for item in reversed(candidates) if item[0] == deepest)


def formal_markers(doc: fitz.Document, chapters: list[dict]) -> list[dict]:
    markers: list[dict] = []
    for page_no, page in enumerate(doc, 1):
        if page_no < 4:
            continue
        lines = page.get_text("text").splitlines()
        for line_index, line in enumerate(lines):
            match = MARKER_RE.match(line)
            if not match:
                continue
            kind, number, named = match.groups()
            markers.append(
                {
                    "kind": kind.title(),
                    "number": number or "",
                    "named": (named or "").strip(),
                    "page": page_no,
                    "line": line_index,
                    "lines": lines,
                    "chapter": chapter_for_page(chapters, page_no),
                }
            )
    cards: list[dict] = []
    for index, marker in enumerate(markers):
        next_marker = markers[index + 1] if index + 1 < len(markers) else None
        body_lines = list(marker["lines"][marker["line"] + 1 :])
        end_page = marker["page"]
        if next_marker and next_marker["page"] == marker["page"]:
            body_lines = marker["lines"][marker["line"] + 1 : next_marker["line"]]
        elif next_marker:
            for page_no in range(marker["page"] + 1, next_marker["page"]):
                body_lines.extend(doc[page_no - 1].get_text("text").splitlines())
            body_lines.extend(next_marker["lines"][: next_marker["line"]])
            end_page = max(marker["page"], next_marker["page"] - 1)
        else:
            for page_no in range(marker["page"] + 1, len(doc) + 1):
                body_lines.extend(doc[page_no - 1].get_text("text").splitlines())
            end_page = len(doc)

        proof_at = next((i for i, line in enumerate(body_lines) if PROOF_RE.match(line)), None)
        statement_lines = body_lines if proof_at is None else body_lines[:proof_at]
        proof_lines = [] if proof_at is None else body_lines[proof_at + 1 :]
        statement = compact("\n".join(statement_lines))
        proof = compact("\n".join(proof_lines))
        context = nearest_context(doc, marker["page"], marker["chapter"])
        label = marker["named"] or context
        title = marker["named"] or f"{marker['kind']} about {context}"
        if marker["number"] and marker["named"]:
            title = marker["named"]
        if not statement:
            statement = f"{marker['kind']} concerning {context}. See the source page for the full statement."
        ident = f"formal-{slug(marker['chapter']['id'])}-{marker['kind'].lower()}-{slug(marker['number'] or str(index + 1))}-{slug(label)}"
        cue = (
            f"What does the {marker['kind'].lower()} “{marker['named']}” state, and what hypotheses does it require?"
            if marker["named"]
            else f"What does this {marker['kind'].lower()} about {context} involve?"
        )
        cards.append(
            {
                "id": ident,
                "kind": marker["kind"],
                "number": marker["number"] or str(index + 1),
                "title": title,
                "page": marker["page"],
                "endPage": end_page,
                "text": statement,
                "recallCue": cue,
                "statement": statement,
                "statementBlocks": blocks(statement),
                "blocks": blocks(statement),
                "proof": proof,
                "proofBlocks": blocks(proof),
                "proofNote": "Source proof extracted from the notes." if proof else "No proof heading detected in the source notes.",
            }
        )
    return cards


def card_key(card: dict) -> tuple:
    return (card.get("kind", ""), str(card.get("number", "")), int(card.get("page", 0) or 0))


def enrich_cards(cid: str, data: dict, doc: fitz.Document) -> None:
    formal = formal_markers(doc, data["chapters"])
    # The script is intentionally idempotent: if it is run again, retain cards
    # already moved into the IB-style arrays as well as the formal-result cards.
    existing = []
    for key in ("items", "examples", "methods", "derivations"):
        existing.extend(data.get(key) or [])
    existing_keys = {card_key(card) for card in existing if card.get("kind") in {"Definition", "Theorem", "Lemma", "Proposition", "Corollary"}}
    for card in formal:
        key = card_key(card)
        # Keep stable ids from the original importer where a formal marker is
        # already represented.  Otherwise add the exact statement as a new
        # recall prompt; this is what substantially increases IA coverage.
        match = next(
            (
                item
                for item in existing
                if item.get("kind") == card["kind"]
                and int(item.get("page", 0) or 0) == card["page"]
                and (
                    item.get("number") == card.get("number")
                    or (card.get("title") and item.get("title", "").lower() == card["title"].lower())
                )
            ),
            None,
        )
        if match:
            for field in ("title", "recallCue", "statement", "statementBlocks", "blocks", "proof", "proofBlocks", "proofNote", "endPage"):
                match[field] = card[field]
        elif key not in existing_keys:
            existing.append(card)
            existing_keys.add(key)

    # Replace the genuinely uninformative prompts left by the first importer.
    # This matters for unnamed results: learners should be cued by the subject,
    # not by an arbitrary theorem number or the word “Definition”.
    formal_kinds = {"Definition", "Theorem", "Lemma", "Proposition", "Corollary"}
    for item in existing:
        kind = item.get("kind", "")
        title = (item.get("title") or "").strip()
        if kind not in formal_kinds:
            continue
        owner = chapter_for_page(data["chapters"], int(item.get("page", 0) or data["chapters"][0]["range"][0]))
        generic = not title or title.lower() in {value.lower() for value in formal_kinds} or title.lower().startswith(kind.lower() + " ")
        if generic:
            subject = owner["name"]
            item["title"] = f"{kind} about {subject}"
            item["recallCue"] = f"What does this {kind.lower()} about {subject} involve?"
        elif not item.get("recallCue") or item.get("recallCue", "").lower().endswith(" involve?"):
            item["recallCue"] = f"What does the {kind.lower()} “{title}” state, and what hypotheses does it require?"

    # The IB data separates formal results, worked examples, methods, and
    # derivations.  Do the same for IA while retaining every card and id.
    data["items"] = [card for card in existing if card.get("kind") not in {"Example", "Method", "Derivation"}]
    data["examples"] = [card for card in existing if card.get("kind") == "Example"]
    data["methods"] = [card for card in existing if card.get("kind") == "Method"]
    data["derivations"] = [card for card in existing if card.get("kind") == "Derivation"]

    # Add useful method/derivation cards to applied IA courses when the source
    # headings describe a technique but the importer classified them as plain
    # examples.  They are separate prompts, not replacements.
    if data["course"].get("reviewProfile") in {"applied", "methods"}:
        for index, item in enumerate(data["examples"]):
            title = item.get("title", "")
            if not re.search(r"(rule|technique|equation|solution|coordinates|operator|field|motion|force|integration|differentiation|series|transform|method)", title, re.I):
                continue
            method = dict(item)
            method["id"] = f"method-{cid}-{slug(title)}-{index + 1}"
            method["kind"] = "Method"
            method["title"] = f"How to use {title}"
            method["recallCue"] = f"Which steps and checks are involved in using {title}?"
            method["proofNote"] = "Method prompt extracted from the course notes."
            data["methods"].append(method)
        data["methods"] = list({item["id"]: item for item in data["methods"]}.values())

    data["typeset"] = {**(data.get("typeset") or {}), "rendered": len(data.get("pages") or []), "errors": 0}


def title_terms(title: str) -> list[str]:
    ignored = {"the", "and", "of", "for", "with", "from", "into", "in", "on", "to", "as", "a", "an", "is", "by", "or"}
    terms = [word for word in re.findall(r"[a-z]{4,}", title.lower()) if word not in ignored]
    # Match “group” with “groups”, “sequence” with “sequences”, etc.  This
    # makes chapter inference from an example-sheet prompt considerably less
    # sensitive to inflection.
    terms.extend(word[:-1] for word in terms if word.endswith("s") and len(word) > 5)
    return list(dict.fromkeys(terms))


def parse_questions(pdf: Path) -> list[tuple[str, str]]:
    doc = fitz.open(pdf)
    questions: list[tuple[str, str]] = []
    for page in doc:
        lines = page.get_text("text").splitlines()
        starts = []
        for index, line in enumerate(lines):
            text = line.strip()
            match = re.match(r"^[*†⋆]?\s*(\d{1,2}[a-z]?)\s*[.)]\s*(.*)$", text, re.I)
            if not match:
                continue
            number, remainder = match.groups()
            starts.append((index, number, remainder))
        for pos, (index, number, remainder) in enumerate(starts):
            stop = starts[pos + 1][0] if pos + 1 < len(starts) else len(lines)
            body = [remainder] + lines[index + 1 : stop]
            prompt = compact("\n".join(body))
            if prompt:
                questions.append((number, prompt))
    return questions


def hint_for_question(prompt: str, course: dict, data: dict) -> tuple[list[str], list[str]]:
    lower = prompt.lower()
    scored = []
    for chapter in data["chapters"]:
        terms = title_terms(chapter["name"])
        score = sum(1 for term in terms if re.search(rf"\b{re.escape(term)}\b", lower))
        scored.append((score, chapter))
    best = sorted(scored, key=lambda row: row[0], reverse=True)
    chosen = [chapter for score, chapter in best if score > 0][:3]
    if not chosen:
        # Apply a useful fallback from explicit vocabulary instead of sending
        # every IA question to chapter one.
        vocabulary = {
            "proof": "foundations-of-proof",
            "induction": "natural-numbers-and-counting",
            "prime": "elementary-number-theory",
            "group": "introduction-to-groups",
            "subgroup": "introduction-to-groups",
            "probability": "fundamentals-of-probability",
            "random variable": "discrete-random-variables",
            "differential": "first-order-differential-equations",
            "vector": "vector-differential-operators",
            "gradient": "vector-differential-operators",
            "matrix": "matrices-and-linear-maps",
            "eigen": "eigenvalues-and-eigenvectors",
            "sequence": "numerical-sequences-and-series",
            "series": "numerical-sequences-and-series",
            "continuity": "continuity-of-functions",
            "derivative": "differentiation",
            "integral": "integration",
        }
        for term, chapter_id in vocabulary.items():
            if term in lower:
                found = next((chapter for chapter in data["chapters"] if chapter["id"] == chapter_id), None)
                if found:
                    chosen = [found]
                    break
    if not chosen:
        chosen = [data["chapters"][0]]

    all_cards = data.get("items", []) + data.get("examples", []) + data.get("methods", []) + data.get("derivations", [])
    relevant = []
    for card in all_cards:
        terms = title_terms(card.get("title", "")) + title_terms(card.get("recallCue", ""))
        score = sum(1 for term in set(terms) if re.search(rf"\b{re.escape(term)}\b", lower))
        owner = chapter_for_page(data["chapters"], int(card.get("page", 0) or chosen[0]["range"][0]))
        if owner["id"] in {chapter["id"] for chapter in chosen} and score:
            relevant.append((score, card))
    relevant.sort(key=lambda row: (-row[0], int(row[1].get("page", 0) or 0)))
    hints = []
    for _, card in relevant[:4]:
        label = card.get("title") or card.get("recallCue")
        prefix = {"Definition": "Definition", "Theorem": "Theorem/result", "Lemma": "Lemma", "Proposition": "Proposition", "Corollary": "Corollary", "Method": "Method", "Example": "Worked example", "Derivation": "Derivation"}.get(card.get("kind"), card.get("kind", "Result"))
        hint = f"{prefix}: {label}."
        if hint not in hints:
            hints.append(hint)
    if not hints:
        hints = [f"Review the section headings and formal results in {chapter['name']}." for chapter in chosen[:2]]
    if course.get("reviewProfile") in {"applied", "methods"}:
        hints.append("Set out the governing equation, choose the relevant method, and check units or boundary conditions.")
    else:
        hints.append("State the relevant definitions precisely before starting the proof, and identify the hypotheses you use.")
    return [chapter["id"] for chapter in chosen], list(dict.fromkeys(hints))[:5]


def enrich_sheets(cid: str, data: dict, sheets: dict) -> None:
    course_sheets = sheets.get("courses", {}).get(cid, {})
    for sheet in course_sheets.get("sheets", []):
        source = ROOT / sheet["source"]
        if not source.exists():
            continue
        parsed = parse_questions(source)
        if not parsed:
            continue
        questions = []
        for index, (number, prompt) in enumerate(parsed, 1):
            chapters, hints = hint_for_question(prompt, data["course"], data)
            questions.append(
                {
                    "id": f"q-{index}",
                    "number": number,
                    "requiredChapters": chapters,
                    "hints": hints,
                    "prompt": prompt,
                }
            )
        sheet["questions"] = questions


def main() -> None:
    section_data = json.loads((ROOT / "chapter-sections.json").read_text(encoding="utf-8"))
    section_data.setdefault("courses", {})
    sheets = json.loads((ROOT / "example-sheets.json").read_text(encoding="utf-8"))
    for cid in IA_COURSES:
        data_path = ROOT / f"{cid}.json"
        data = json.loads(data_path.read_text(encoding="utf-8"))
        source = ROOT / data["course"]["source"]
        doc = fitz.open(source)
        chapter_map = {}
        for chapter in data["chapters"]:
            sections = toc_sections(doc, chapter)
            chapter_map[chapter["id"]] = {
                "title": chapter["name"],
                "sourceRange": chapter["range"],
                "pdf": f"assets/chapter-pdfs/{cid}/{chapter['id']}.pdf",
                "pageCount": chapter["range"][1] - chapter["range"][0] + 1,
                "sections": sections,
            }
        section_data["courses"][cid] = {"title": data["course"]["title"], **chapter_map}
        enrich_cards(cid, data, doc)
        enrich_sheets(cid, data, sheets)
        typeset_dir = ROOT / f"assets/{cid}-typeset"
        typeset_dir.mkdir(parents=True, exist_ok=True)
        for page_number, page in enumerate(doc, 1):
            (typeset_dir / f"page-{page_number}.html").write_text(
                make_positioned_typeset_html(data["course"]["title"], page), encoding="utf-8"
            )
        data["typeset"] = {
            **(data.get("typeset") or {}),
            "engine": "positioned PDF transcript",
            "rendered": len(doc),
            "errors": 0,
        }
        data_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        print(cid, "cards", sum(len(data.get(key) or []) for key in ("items", "examples", "methods", "derivations")), "formal sections", sum(len(value.get("sections", [])) for value in chapter_map.values()))
    (ROOT / "chapter-sections.json").write_text(json.dumps(section_data, ensure_ascii=False), encoding="utf-8")
    (ROOT / "example-sheets.json").write_text(json.dumps(sheets, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
