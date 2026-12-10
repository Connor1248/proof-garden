import json, re, shutil, html
from pathlib import Path
import fitz

ROOT = Path(__file__).resolve().parents[1]
DOWNLOADS = Path(r"C:\Users\conno\Downloads\new courses")
ASSETS = ROOT / "assets"
COURSES = [
    ("analysis-i", "Analysis I", "analysis i", "AnalysisI.pdf", "pure", "Analysis_I.pdf"),
    ("differential-equations", "Differential Equations", "differential equations", "DifferentialEquations (1).pdf", "applied", "Differential_Equations.pdf"),
    ("dynamics-relativity", "Dynamics and Relativity", "dynamics and relativity", "DynamicsAndRelativity.pdf", "applied", "Dynamics_and_Relativity.pdf"),
    ("groups", "Groups", "groups", "Groups.pdf", "pure", "Groups.pdf"),
    ("numbers-sets", "Numbers and Sets", "numbers and sets", "NumbersAndSets.pdf", "pure", "Numbers_and_Sets.pdf"),
    ("probability", "Probability", "probability", "Probability.pdf", "pure", "Probability.pdf"),
    ("vector-calculus", "Vector Calculus", "vector calculus", "VectorCalculus.pdf", "applied", "Vector_Calculus.pdf"),
    ("vectors-matrices", "Vectors and Matrices", "vectors and matrices", "VectorsAndMatrices.pdf", "pure", "Vectors_and_Matrices.pdf"),
]

def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")

def kind_for(title, text):
    t = (title + " " + text[:200]).lower()
    if "definition" in t: return "Definition"
    if "theorem" in t: return "Theorem"
    if "lemma" in t: return "Lemma"
    if "proposition" in t: return "Proposition"
    if "corollary" in t: return "Corollary"
    if any(word in t for word in ("algorithm", "method", "rules", "test", "technique")): return "Method"
    return "Example"

def blocks(text):
    text = re.sub(r"\s+", " ", text).strip()
    if not text: return []
    return [{"kind":"paragraph", "parts":[{"kind":"text", "text":text}]}]

def page_text(doc, page_no):
    return doc[page_no-1].get_text("text") if 1 <= page_no <= len(doc) else ""

def make_page_html(title, page_no, text):
    safe = html.escape(text).replace("\n", "<br>")
    return f'''<!doctype html><meta charset="utf-8"><style>body{{margin:32px 42px;color:#20251f;background:#fffefa;font:16px/1.65 Georgia,serif}}.meta{{font:10px ui-monospace,monospace;letter-spacing:.08em;color:#778170;text-transform:uppercase;border-bottom:1px solid #dfe4da;padding-bottom:10px;margin-bottom:20px}}.text{{white-space:normal}}br{{line-height:1.1}}</style><div class="meta">{html.escape(title)} · source page {page_no}</div><div class="text">{safe}</div><script>parent.postMessage({{type:'pg-page-size',height:document.body.scrollHeight}},location.origin)</script>'''

def import_course(course_id, title, folder_name, source_name, profile, paper_name):
    source = DOWNLOADS / folder_name / source_name
    if not source.exists(): raise FileNotFoundError(source)
    doc = fitz.open(source)
    out_pdf = ASSETS / f"{course_id}.pdf"; shutil.copy2(source, out_pdf)
    toc = doc.get_toc()
    top = [(i, item[1].strip(), item[2]) for i,item in enumerate(toc) if item[0] == 1 and item[2] >= 3]
    if not top: top = [(0, title, 3)]
    chapters=[]
    for i,(_, name, start) in enumerate(top):
        end = (top[i+1][2]-1) if i+1 < len(top) else len(doc)
        cid = slug(name)
        chapters.append({"id":cid,"name":name,"range":[start,end],"short":name})
        cdir = ASSETS / "chapter-pdfs" / course_id; cdir.mkdir(parents=True, exist_ok=True)
        cpdf = fitz.open(); cpdf.insert_pdf(doc, from_page=start-1, to_page=end-1); cpdf.save(cdir / f"{cid}.pdf"); cpdf.close()
    pages=[]
    for n in range(1,len(doc)+1):
        text=page_text(doc,n); owner="front"
        for ch in chapters:
            if ch["range"][0] <= n <= ch["range"][1]: owner=ch["id"]
        pages.append({"n":n,"chapter":owner,"text":text,"blocks":blocks(text)})
    entries=[]
    interesting=[(level,name,page) for level,name,page in toc if level in (2,3) and page >= 3]
    for i,(level,name,page) in enumerate(interesting):
        next_page=interesting[i+1][2]-1 if i+1<len(interesting) else page
        text=page_text(doc,page)
        ch=next((c for c in chapters if c["range"][0] <= page <= c["range"][1]),chapters[0])
        kind=kind_for(name,text); ident=f"{kind.lower()}-{course_id}-{i+1}"
        cue=f"What does {name} involve?" if name else "What is the key result or method on this page?"
        statement=text[:1800].strip()
        item={"id":ident,"kind":kind,"number":str(i+1),"title":name,"page":page,"endPage":max(page,next_page),"text":statement,"recallCue":cue,"statement":statement,"statementBlocks":blocks(statement),"blocks":blocks(statement),"proof":"","proofNote":"Use the source page for the full derivation or proof."}
        entries.append(item)
    typeset_dir=ASSETS / f"{course_id}-typeset"; typeset_dir.mkdir(parents=True,exist_ok=True)
    for n,p in enumerate(pages,1): (typeset_dir/f"page-{n}.html").write_text(make_page_html(title,n,p["text"]),encoding="utf-8")
    data={"course":{"title":title,"code":"1A","source":f"assets/{course_id}.pdf","pageCount":len(doc),"reviewProfile":profile,"courseStyle":profile},"chapters":chapters,"pages":pages,"items":entries,"examples":[],"methods":[],"derivations":[],"typeset":{"engine":"plain transcript","rendered":len(pages),"errors":0}}
    (ROOT/f"{course_id}.json").write_text(json.dumps(data,ensure_ascii=False),encoding="utf-8")
    return data, chapters

def add_sheets(course_id, title, folder_name, chapters):
    path=ROOT/"example-sheets.json"; data=json.loads(path.read_text(encoding="utf-8")); data.setdefault("courses",{})
    sheets=[]; folder=DOWNLOADS/folder_name
    for pdf in sorted(folder.glob("*.pdf")):
        if pdf.name.lower() in {x[3].lower() for x in COURSES}: continue
        if not re.search(r"sheet|a\d|ns_|pex",pdf.name,re.I): continue
        out=ASSETS/"example-sheets"/course_id; out.mkdir(parents=True,exist_ok=True); target=out/(slug(pdf.stem)+".pdf"); shutil.copy2(pdf,target)
        d=fitz.open(pdf); text="\n".join(p.get_text("text") for p in d); nums=sorted(set(re.findall(r"(?:^|\n)\s*(\d{1,2})(?:[.)]|\s)",text)))
        questions=[]
        for j,num in enumerate(nums): questions.append({"id":f"q-{j+1}","number":num,"requiredChapters":[chapters[0]["id"]] if chapters else [],"hints":["Review the definitions, results, and methods in the linked chapter."]})
        sheets.append({"id":slug(pdf.stem),"title":pdf.stem,"source":f"assets/example-sheets/{course_id}/{target.name}","pageCount":len(d),"questions":questions})
    if sheets: data["courses"][course_id]={"title":title,"sheets":sheets}; path.write_text(json.dumps(data,ensure_ascii=False),encoding="utf-8")

def main():
    courses=json.loads((ROOT/"courses.json").read_text(encoding="utf-8")); sections=json.loads((ROOT/"chapter-sections.json").read_text(encoding="utf-8")); past=json.loads((ROOT/"past-questions.json").read_text(encoding="utf-8"));
    sections.setdefault("courses",{})
    for cid,title,folder,source,profile,paper in COURSES:
        data,chs=import_course(cid,title,folder,source,profile,paper)
        if not any(c.get("id")==cid for c in courses): courses.append({"id":cid,"title":title,"code":"1A","data":f"{cid}.json"})
        chapter_map={}
        for ch in chs:
            chapter_map[ch["id"]]={"pdf":f"assets/chapter-pdfs/{cid}/{ch['id']}.pdf","sections":[{"id":f"{ch['id']}-contents","title":ch["name"],"level":1,"sourcePage":ch["range"][0],"localPage":1}]}
        sections["courses"][cid]={"title":title,"chapters":chapter_map}
        past.setdefault(cid,[])
        add_sheets(cid,title,folder,chs)
    (ROOT/"courses.json").write_text(json.dumps(courses,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    (ROOT/"chapter-sections.json").write_text(json.dumps(sections,ensure_ascii=False),encoding="utf-8")
    (ROOT/"past-questions.json").write_text(json.dumps(past,ensure_ascii=False),encoding="utf-8")

if __name__ == "__main__": main()
