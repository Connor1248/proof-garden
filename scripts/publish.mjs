import { cp, mkdir } from 'node:fs/promises';
import { build } from 'esbuild';
import courses from '../courses.json' with { type: 'json' };

await mkdir('dist', { recursive: true });
await Promise.all([
  build({ entryPoints: ['app.js'], bundle: true, format: 'esm', outfile: 'dist/app.js' }),
  ...[
    'index.html', 'styles.css', 'assets', 'courses.json', 'example-sheets.json',
    'chapter-sections.json', 'past-questions.json', 'recall-cards', ...courses.map(course => course.data)
  ].map(file => cp(file, `dist/${file}`, { recursive: true }))
]);
