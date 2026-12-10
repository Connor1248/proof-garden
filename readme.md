# Proof Garden

A free study site seeded with twenty-four Cambridge courses: eight Part IA courses plus sixteen Part IB courses, including Complex Analysis, Complex Methods, Electromagnetism, Fluid Dynamics, Geometry, Groups/Rings/Modules, Numerical Analysis, Statistics, and Topological Spaces. Search, course pages, and review sessions run in the browser. Guest progress stays in that browser. An optional account syncs chapter completion, review schedules, custom cards, past question attempts, XP, and streaks across devices. Accounts keep their data separate.

Use **Sign in** in the header to create an account or sign in with email and password. New accounts confirm their email. If you studied as a guest, open the study profile menu after signing in and choose **Copy all browser progress**. This one-time copy includes the selected study year, exam plan, playlists, schedules, question history, custom cards, and other progress; it leaves the guest data in place. **Reset progress** affects the current account or guest profile, not both.

## Run or deploy

Install dependencies with `npm ci` on Node.js 24, then run `npm run build`. The build writes a self-contained static site to `dist/`.

The app is intentionally host-agnostic. Guest study does not require a server: progress is saved in the browser's local storage. Optional cross-device sync uses Supabase Auth and one row of Postgres data per account. It does not use Netlify or a Netlify token. The included GitHub Actions workflow builds `dist/` and publishes it to Pages whenever the `main` branch changes.

To publish it, create a GitHub repository, push this folder to its `main` branch, then enable **Settings → Pages → GitHub Actions**. GitHub supplies the workflow token automatically; no Netlify token or secret is needed. Your site will be available at `https://<your-github-name>.github.io/<repository-name>/`.

### Enable cross-device sync

1. Create a Supabase project on the Free plan.
2. In **SQL Editor**, run `supabase/migrations/20261210000000_create_study_progress.sql`.
3. In **Authentication → URL Configuration**, add your GitHub Pages URL to the allowed redirect URLs.
4. Copy `supabase-config.example.js` to `supabase-config.js` and fill in the Project URL and **publishable** key from **Project Settings → API**. Never use a `service_role` key in this file.
5. Commit and push. New accounts can then sign in from any device and the app will sync progress automatically, while offline changes remain available locally.

Stop the local server by pressing Ctrl+C in PowerShell.

## What's included

- All twenty-four course-note PDFs, available from the site as the source of truth.
- The notes reader opens a chapter-only PDF by default. Each chapter has its own PDF, made from the corresponding pages of the supplied course PDF. Detailed section links come from each PDF's contents bookmarks and work in the PDF, continuous typeset transcript, and searchable text views. Searching a chapter highlights and navigates through each occurrence in order, with previous/next controls and Enter/Shift+Enter shortcuts. Recall cards show the relevant definition or result directly on the site with mathematical notation rendered as MathML; an available proof is shown separately in an expandable section.
- A searchable page reader, formal-result indexes for every course, worked examples, and course-specific method and derivation guides.
- Each course has a sequential roadmap: read the available chapter, mark it complete, then its recall cards join the course's continuous due queue. Later chapters unlock in order.
- The course overview includes a skill map: completed chapters stay available to revisit, the next area unlocks in sequence, and cards marked “Again” add a quick link back to that topic. Study activity earns 25 XP for finishing a chapter, 5 XP for attempting a recall card (once per card each day), and 4 XP for marking a card as tricky (once per card each day).
- Study days and streaks are tracked across courses. One missed day is automatically protected; the safety net refills at each seven-day streak milestone. The overview shows the last seven days, total study days, longest streak, XP, and level.
- The Example sheets section displays the original supplied PDFs. Each sheet has a course chapter prerequisite list and expandable per-question hints naming the relevant results, definitions, and methods.
- Each developed course has a Past questions section containing the locally saved Tripos question PDF from the Gareth Taylor archive, a daily short and long question prompt, and a persistent year/question completion log. The log is stored separately for each course and can be reset with course progress.
- Each review run processes all cards currently due. Correct answers progress through 30 minutes, 1 day, 2 days, 7 days, 14 days, then 1 month; later correct reviews repeat the 1-month interval. “Again” moves the card back one interval step and schedules it at that interval.
- Custom cards are stored separately for each course. They can be created, edited, deleted, and practised manually without joining the scheduled review queue or affecting course review counts and timers. Practice attempts can earn effort XP. Resetting course progress leaves these personal cards intact.
- A separate custom session builder selects existing course cards by topic or by most-missed history. It includes cards from locked chapters and never changes their due dates, review intervals, or course recall totals. Miss counts are saved separately from scheduling; older “Again” responses made before miss tracking are not included.
- The course overview includes an exam command centre with an exam date, target grade, weekly study budget, prioritised courses, a daily study recommendation, final-14-days guidance, syllabus/readiness metrics, confidence calibration, and a marks-based topic heatmap.
- Past-question records can store marks, time, confidence, error type, reflection, and a reattempt date. Question rows offer progressive topic/method/first-step/marking guidance, correction-loop links into similar topic practice, and saved paper-specific playlists. Timed sessions can mix prioritised courses, and keyboard shortcuts support recall and exam navigation.
- Analysis II, Linear Algebra, Markov Chains, and Optimisation use a pure-maths review balance that emphasizes definitions, results, and proofs. Methods, Variational Principles, and Quantum Mechanics give more weight to methods, derivations, and examples. Self-ratings schedule later reviews in this browser.
- Results without a meaningful title use a subject cue on the card, so recall focuses on the mathematics instead of the result number.
- Source-page links from indexed results and recall cards.
- A mobile layout and course progress summary.

The searchable indexes are generated from PDF text extraction, and the method and derivation guides are tied to source page ranges. Formula rendering is prepared in the included course data, so it works without a paid service or runtime CDN. The Analysis II notes mark some proof parts “Not lectured”; their source text remains visible and missing steps have separate, clearly labelled supplementary proofs. The source PDFs remain available where extracted page layout or notation needs checking.

## Add another course

For a differently styled IB notes pack, place the supplied PDFs somewhere in the project, copy `course-import.manifest.example.json` to `course-import.manifest.json`, and fill in the course ID, title, `1B` code, profile, and source paths. Then run:

```powershell
python scripts/import_course_notes.py --manifest course-import.manifest.json --dry-run
python scripts/import_course_notes.py --manifest course-import.manifest.json
python scripts/validate_course_data.py
python scripts/validate_course_data.py --strict new-ib-course
python scripts/index_past_questions.py
npm run build
```

The importer prefers PDF bookmarks, falls back to numbered or typographic headings, preserves a positioned/selectable page transcript, marks image-only pages instead of dropping them, and extracts standalone or inline definitions, results, examples, methods, derivations, and proofs. Past-paper indexing discovers every PDF in `assets/past-questions`, so a new course only needs a matching `{course-id}.pdf` there. Keep a private copy of the folder if you do not want your notes published. The older `scripts/import_new_courses.py` remains available for the original Part IA batch.

## Source notes

The included documents are the supplied Cambridge Part IA notes for 2026, the Part IB notes for Michaelmas/Easter 2026, and the matching Part IA/Part IB past-paper booklets from Gareth Taylor's tripos archive. The notes identify themselves as unofficial; their source PDFs are included for checking extraction and notation.
