import argparse
import json
import re
from pathlib import Path
import fitz

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/"past-questions.json"

PAPER_HEADER_RE=re.compile(r"\bPaper\s+(\d+)\s*,?\s*Section\b",re.I)
QUESTION_LABEL_RE=re.compile(r"^\s*(?:[(*∗†⋆]\s*)?((?:\d+\/[A-Za-z]+\/\d+[A-Z]?)|(?:\d{1,2}[A-Z]?)|(?:\d{1,2}))\s*[.)]?\s*(.*)$")
FOOTER_YEAR_RE=re.compile(r"Part\s+(?:IA|IB)\s*,\s*(?:Paper\s+\d+\s*(?:\[[^\]]+\]\s*)?)?(20\d{2})",re.I)

def page_year(text):
    """Read the year from the paper footer, even when it appears twice."""
    footer_years=FOOTER_YEAR_RE.findall(text)
    if footer_years: return footer_years[-1]
    standalone=re.findall(r"(?m)^\s*(20\d{2})\s*$",text)
    if standalone: return standalone[-1]
    years=re.findall(r"\b(20\d{2})\b",text)
    return years[0] if len(set(years))==1 else None

def question_starts(text):
    """Find real question labels in both archive layouts.

    Recent papers put a printed page number above “Paper n, Section …” and
    then put the actual numeric question number below it.  Older papers use
    labels such as 10G or 1/I/3C.  Numeric-only labels are accepted only just
    after a paper header, which prevents formula fragments and page numbers
    from becoming fake questions.
    """
    lines=text.splitlines()
    headers=[(index,match.group(1)) for index,line in enumerate(lines) if (match:=PAPER_HEADER_RE.search(line))]
    starts=[]
    for index,line in enumerate(lines):
        if re.match(r"^\s*\(\d+\.", line):
            # Joint-paper sub-question labels such as (3.1G) are part of the
            # parent question, not independent paper questions.
            continue
        match=QUESTION_LABEL_RE.match(line)
        if not match:
            continue
        number,remainder=match.groups()
        numeric_only=number.isdigit()
        previous_header=max((header for header in headers if header[0] < index),default=None,key=lambda item:item[0])
        next_header=min((header for header in headers if header[0] > index),default=None,key=lambda item:item[0])
        if numeric_only:
            # A numeric question label follows the current paper header.  A
            # numeric page label precedes it and is discarded.
            if remainder.strip() or previous_header is None or index - previous_header[0] > 3:
                continue
        else:
            # Lettered labels belong immediately after a paper header, or at
            # the top of an older paper that has no explicit header line.
            # Restricting them to those positions prevents formula fragments
            # such as “4D” from becoming fake questions.
            if (previous_header is None and index > 4) or (previous_header is not None and index - previous_header[0] > 6):
                continue
        starts.append((index,number,remainder,previous_header[1] if previous_header else None))
    return starts

def course_ids(requested=None):
    if requested:
        return requested
    folder = ROOT / "assets" / "past-questions"
    return sorted(path.stem for path in folder.glob("*.pdf")) if folder.exists() else []

def index_course(cid, paper_label="Part IB"):
    pdf=ROOT/"assets"/"past-questions"/f"{cid}.pdf"; doc=fitz.open(pdf)
    image_dir=ROOT/"assets"/"past-question-images"/cid; image_dir.mkdir(parents=True,exist_ok=True)
    for image in image_dir.glob("*.png"): image.unlink()
    rows=[]
    current_year=None
    for page_no,page in enumerate(doc,1):
        text=page.get_text("text")
        # Cover pages list every year. Question pages carry the authoritative
        # paper footer, which can print the same year more than once.
        detected_year=page_year(text)
        if detected_year: current_year=detected_year
        year=current_year
        starts=question_starts(text)
        if not year or not starts: continue
        blocks=sorted(page.get_text("blocks"),key=lambda b:(b[1],b[0]))
        line_offsets=[]
        offset=0
        for line in text.splitlines(True):
            line_offsets.append(offset)
            offset+=len(line)
        block_line_ranges=[]
        line_cursor=0
        for block in blocks:
            count=max(1,len(block[4].splitlines()))
            block_line_ranges.append((line_cursor,line_cursor+count-1,block[1],block[4]))
            line_cursor+=count
        for i,(line_index,number,remainder,paper_number) in enumerate(starts):
            start=line_offsets[line_index] if line_index < len(line_offsets) else 0
            end=line_offsets[starts[i+1][0]] if i+1<len(starts) and starts[i+1][0] < len(line_offsets) else len(text)
            prompt=re.sub(r"\s+"," ",text[start:end]).strip()
            prompt=re.sub(rf"^\s*[(*∗†⋆]?\s*{re.escape(number)}\s*[.)]?\s*","",prompt,flags=re.I).strip()
            prompt=re.sub(r"\s+(?:Part IA|Part IB)\s+20\d{2}.*$","",prompt)
            leading=int(re.match(r"\d+",number).group())
            section="short" if leading<=4 else "long"
            safe_number=re.sub(r"[^A-Za-z0-9_-]+","-",number).strip("-")
            row_key=f"{year}-{safe_number}-paper{paper_number or 'x'}-p{page_no}"
            # Crop from this question heading to the next question heading/footer.
            ys=[top for first,last,top,bt in block_line_ranges if first <= line_index <= last]
            top=(min(ys)-10) if ys else 30
            next_top=None
            if i+1<len(starts):
                next_index=starts[i+1][0]
                next_ys=[y for first,last,y,bt in block_line_ranges if first <= next_index <= last]
                next_top=min(next_ys) if next_ys else None
            bottom=(next_top-12 if next_top else page.rect.height-34)
            bottom=max(bottom,top+80)
            pix=page.get_pixmap(matrix=fitz.Matrix(1.45,1.45),clip=fitz.Rect(24,top,page.rect.width-24,bottom),alpha=False)
            pix.save(image_dir/f"{row_key}.png")
            rows.append({"year":year,"number":number,"section":section,"page":page_no,"prompt":prompt,"paper":paper_label,"paperNumber":paper_number})
    return rows

def main():
    parser=argparse.ArgumentParser(description="Index all local past-paper PDFs into past-questions.json.")
    parser.add_argument("course_ids",nargs="*",help="Course IDs to index; omit to discover every PDF in assets/past-questions.")
    parser.add_argument("--paper",default=None,help="Override the paper label stored on each indexed question.")
    args=parser.parse_args()
    data=json.loads(OUT.read_text(encoding="utf-8"))
    catalog=json.loads((ROOT/"courses.json").read_text(encoding="utf-8"))
    codes={row.get("id"):row.get("code") for row in catalog}
    indexed={}
    for cid in course_ids(args.course_ids):
        pdf=ROOT/"assets"/"past-questions"/f"{cid}.pdf"
        if not pdf.exists():
            print(f"skip {cid}: {pdf} not found")
            continue
        paper_label=args.paper or ("Part IA" if codes.get(cid)=="1A" else "Part IB")
        data[cid]=index_course(cid,paper_label)
        indexed[cid]=len(data[cid])
    OUT.write_text(json.dumps(data,ensure_ascii=False),encoding="utf-8")
    print(indexed)

if __name__=='__main__': main()
