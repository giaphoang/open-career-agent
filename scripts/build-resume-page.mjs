import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const list = items => `<ul>${items.map(item => `<li>${escape(item)}</li>`).join('')}</ul>`;

export function renderResumePage(resume) {
  const experience = resume.experience.map(job => `
        <article class="role">
          <div class="role-head">
            <h3>${escape(job.organization)} <span>· ${escape(job.location)}</span></h3>
            <p class="period">${escape(job.period)}</p>
          </div>
          <p class="role-title">${escape(job.title)}</p>
          ${list(job.bullets)}
        </article>`).join('');
  const projects = resume.projects.map(project => `
        <article class="project">
          <h3>${escape(project.name)}${project.badge ? ` <span class="badge">${escape(project.badge)}</span>` : ''}</h3>
          <p class="stack">${escape(project.stack.join(' · '))}</p>
          ${list(project.bullets)}
        </article>`).join('');
  const skills = resume.skills.map(group => `<p><strong>${escape(group.label)}:</strong> ${escape(group.items.join(', '))}</p>`).join('');
  const contact = resume.contact.map(item => `<a href="${escape(item.url)}">${escape(item.label)} ↗</a>`).join('');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark light" />
    <meta name="robots" content="index, follow" />
    <title>${escape(resume.name)} — Resume</title>
    <style>
      :root { color-scheme: dark; --line: #292524; --muted: #a8a29e; --text: #d6d3d1; --strong: #fafaf9; --surface: #0c0a09; }
      * { box-sizing: border-box; }
      body { margin: 0; background: #000; color: var(--text); font: 15px/1.65 'DM Sans', system-ui, sans-serif; }
      main { width: min(920px, calc(100% - 2rem)); margin: 0 auto; padding: 2.5rem 0 3rem; }
      header, section { border-bottom: 1px solid var(--line); padding: 1.4rem 0; }
      header { padding-top: 0; }
      .eyebrow { margin: 0 0 .4rem; color: var(--muted); font-size: .68rem; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
      h1 { margin: 0; color: var(--strong); font: 400 clamp(2.2rem, 6vw, 3.6rem)/1.05 Georgia, serif; letter-spacing: -.03em; }
      .headline { margin: .5rem 0 1rem; color: var(--text); font-weight: 600; }
      nav { display: flex; flex-wrap: wrap; gap: .8rem 1.4rem; }
      a { color: var(--strong); text-underline-offset: .2em; }
      h2 { margin: 0 0 1rem; color: var(--muted); font-size: .72rem; letter-spacing: .14em; text-transform: uppercase; }
      h3 { margin: 0; color: var(--strong); font-size: 1.05rem; }
      h3 span { color: var(--muted); font-weight: 400; }
      .period, .stack { margin: .1rem 0 0; color: var(--muted); font-size: .85rem; }
      .role, .project { padding: 0 0 1.2rem; }
      .role:last-child, .project:last-child { padding-bottom: 0; }
      .role-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .25rem 1rem; }
      .role-title { margin: .15rem 0 .55rem; font-weight: 700; }
      .badge { margin-left: .35rem; padding: .15rem .45rem; border: 1px solid #44403c; border-radius: 999px; color: var(--text); font-size: .7rem; font-weight: 600; vertical-align: middle; }
      ul { margin: .35rem 0 0; padding-left: 1.15rem; }
      li { margin: .3rem 0; }
      p { margin: .4rem 0; }
      footer { padding-top: 1.6rem; color: var(--muted); font-size: .85rem; }
      @media print {
        :root { color-scheme: light; }
        body { background: #fff; color: #111; }
        main { width: auto; padding: 0; }
        h1, h3, a, strong { color: #111; }
        .eyebrow, h2, h3 span, .period, .stack, footer, .badge { color: #444; }
        header, section { border-color: #bbb; }
        .badge { border-color: #888; }
        a { text-decoration: none; }
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <p class="eyebrow">Resume</p>
        <h1>${escape(resume.name)}</h1>
        <p class="headline">${escape(resume.headline)}</p>
        <nav aria-label="Contact">${contact}</nav>
      </header>
      <section aria-labelledby="education">
        <h2 id="education">Education</h2>
        <h3>${escape(resume.education.school)}</h3>
        <p>${escape(resume.education.degree)} · ${escape(resume.education.period)}</p>
        <p class="stack">${escape(resume.education.detail)}</p>
      </section>
      <section aria-labelledby="skills">
        <h2 id="skills">Skills</h2>
        ${skills}
      </section>
      <section aria-labelledby="experience">
        <h2 id="experience">Work Experience</h2>
        ${experience}
      </section>
      <section aria-labelledby="projects">
        <h2 id="projects">Project</h2>
        ${projects}
      </section>
      <section aria-labelledby="awards">
        <h2 id="awards">Awards &amp; Achievements</h2>
        ${list(resume.awards)}
      </section>
      <footer><a href="./">← Back to the portfolio</a></footer>
    </main>
  </body>
</html>
`;
}

export async function buildResumePage({ root = process.cwd(), output = 'public/resume.html' } = {}) {
  const source = JSON.parse(await readFile(resolve(root, 'src/data/resume.json'), 'utf8'));
  await writeFile(resolve(root, output), renderResumePage(source));
  return source;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildResumePage();
  console.log('Wrote public/resume.html');
}
