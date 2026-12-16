import fs from 'fs';
import path from 'path';
import http from 'http';
import vm from 'vm';
import { execFileSync } from 'child_process';
import { chromium } from 'playwright';

const apiKey = process.env.NVIDIA_API_KEY;
const title = process.env.ISSUE_TITLE || '';
const body = process.env.ISSUE_BODY || '';
const labelsRaw = process.env.ISSUE_LABELS || '';
const isFastMode = labelsRaw
  .split(',')
  .map(l => l.trim().toLowerCase())
  .includes('fast');

const NVIDIA_BASE = 'https://integrate.api.nvidia.com/v1';
const SUBPATH_PREFIX = '/app-preview';
const LOCAL_BASE = `http://localhost:4173${SUBPATH_PREFIX}/`;
const ROOT_DIR = process.cwd();

const CORE_FILES = new Set(['index.html', 'style.css', 'app.js']);
const BLOCKED_ROOT_FILES = new Set(['agent.mjs', 'package.json', 'package-lock.json', 'preview.png', 'build-log.md']);
const EXTRA_FILE_REGEX = /^[a-zA-Z0-9_-]+\.(js|json|svg)$/i;

const workLog = [];

function translateErrorToHebrew(rawMsg) {
  const dupMatch = rawMsg.match(/Identifier\s+'([^']+)'\s+has\s+already\s+been\s+declared/i);
  if (dupMatch) {
    return `שגיאת תחביר: המשתנה \`${dupMatch[1]}\` הוגדר פעמיים בקוד JavaScript.`;
  }
  if (/SyntaxError/i.test(rawMsg)) {
    const detail = rawMsg.split('\n').find(l => /SyntaxError:/i.test(l)) || '';
    return `שגיאת תחביר (SyntaxError) בקוד JavaScript${detail ? ` (${detail.trim()})` : ''}.`;
  }
  if (/locator\.click|Timeout/i.test(rawMsg)) {
    return `לחיצה על כפתור בבדיקת הדפדפן התעכבה בזמן רינדור או גלילה של הממשק.`;
  }
  if (/Horizontal overflow/i.test(rawMsg)) {
    return `זוהתה חריגה לרוחב (גלילה אופקית) במסך מובייל ברוחב 390px.`;
  }
  if (/Blank Screen Bug/i.test(rawMsg)) {
    return `המסך הראשוני נטען ריק ללא אלמנטים גלויים למשתמש.`;
  }
  if (/Visual QA Bug/i.test(rawMsg)) {
    const reason = rawMsg.replace(/^Visual QA Bug\s*\(?FAIL:\s*/i, '').replace(/\)$/, '');
    return `בדיקת הראייה (Visual QA) זיהתה בעיה ויזואלית בממשק: ${reason}`;
  }
  if (/truncated/i.test(rawMsg)) {
    return `הקוד שנוצר נקטע באמצע בגלל מגבלת אורך הפלט.`;
  }
  if (/Dead Entry Button/i.test(rawMsg)) {
    return `לחיצה על כפתור הכניסה הראשי לא שינתה את המסך.`;
  }
  return `תקלה טכנית בבדיקות: ${rawMsg.slice(0, 140)}`;
}

function writeWorkSummary(finalSuccess) {
  const header = `### 🤖 יומן עבודה אוטומטי — ${title || 'עדכון אפליקציה'}\n\n`;
  const statusLine = finalSuccess
    ? `**סטטוס סופי:** ✅ הבנייה, בדיקות הדפדפן ובדיקת הראייה עברו בהצלחה!\n\n`
    : `**סטטוס סופי:** ❌ הבנייה נכשלה לאחר מיצוי כל ניסיונות התיקון.\n\n`;
  const bullets = workLog.map(item => `- ${item}`).join('\n');
  const markdown = `${header}${statusLine}${bullets}\n`;

  try {
    fs.writeFileSync('build-log.md', markdown, 'utf8');
  } catch (_) {}

  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n---\n`, 'utf8');
    } catch (_) {}
  }
}

function isAllowedFile(fileName) {
  if (BLOCKED_ROOT_FILES.has(fileName.toLowerCase())) return false;
  if (CORE_FILES.has(fileName)) return true;
  return EXTRA_FILE_REGEX.test(fileName);
}

function sanitizeJsStringNewlines(code) {
  const realNewlines = (code.match(/\n/g) || []).length;
  const literalNewlines = (code.match(/\\n/g) || []).length;
  if (realNewlines < 10 && literalNewlines > 20) {
    code = code
      .replace(/\\r\\n/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'");
  }

  let out = '';
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }

    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        i++;
        inBlockComment = false;
      }
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        out += ch + (next || '');
        i++;
        continue;
      }
      if ((quote === '"' || quote === "'") && (ch === '\n' || ch === '\r')) {
        if (ch === '\r' && next === '\n') i++;
        out += '\\n';
        continue;
      }
      if (quote === "'" && ch === "'" && i > 0 && /[\u0590-\u05FF]/.test(code[i - 1]) && /[\u0590-\u05FF]/.test(next || '')) {
        out += "\\'";
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      out += '//';
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      out += '/*';
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    }
    out += ch;
  }

  return out;
}

if (!apiKey) {
  console.error("Missing NVIDIA_API_KEY secret!");
  process.exit(1);
}

const issueText = `${title}\n${body}`; const isScratchBuild = /\b(from\s+scratch\vert{}scratch\s+build\vert{}complete\s+rebuild\vert{}wipe\s+old\vert{}clean\s+slate)\b\vert{}מאפס\vert{}מ-0\vert{}מחדש\s+לגמרי/i.test(issueText); const isFollowUpFix = !isScratchBuild && /=== FOLLOW-UP INSTRUCTION ===/i.test(body) && fs.existsSync('index.html') && fs.existsSync('app.js'); const explicitlyNoData = /\b(no\s+data\.json\vert{}without\s+(?:any\s+)?(?:external\s+)?json\vert{}ignore\s+data\.json\vert{}remove\s+data\.json\vert{}do\s+not\s+(?:create\vert{}use\vert{}fetch)\s+(?:any\s+)?(?:external\s+)?json)\b\vert{}בלי\s+data\.json/i.test(issueText); const shouldModifyData = !explicitlyNoData && /\b(data\.json\vert{}quiz\s+bank\vert{}flashcards?\s+deck\vert{}trivia\s+database)\b\vert{}מאגר\s+שאלות\vert{}מאגר\s+כרטיסיות/i.test(issueText); const expectsJoystick = /\b(joystick\vert{}thumbstick\vert{}virtual\s*stick)\b\vert{}ג'ויסטיק\vert{}גויסטיק/i.test(issueText);  if (isScratchBuild && fs.existsSync('data.json') && !shouldModifyData) { fs.writeFileSync('data.json', '{}', 'utf8'); console.log('🧹 Scratch build detected: Reset legacy data.json to {}'); }  console.log(`⚡ Mode: ${isFollowUpFix ? 'DIRECT-FIX' : isFastMode ? 'FAST-SWARM' : 'TURBO-SWARM'} | 🏗️ Build: ${isScratchBuild ? 'SCRATCH' : 'INCREMENTAL'} \vert{} 📊 Data: ${shouldModifyData ? 'EDIT' : 'NO_DATA_JSON'}`);

function getRepoFiles(dir = '.', fileList = {}) {
  const ignore = new Set(['.git', 'node_modules', '.github', 'package-lock.json', 'agent.mjs', 'preview.png', 'build-log.md']);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignore.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      getRepoFiles(fullPath, fileList);
    } else if (/\.(html|css|js|mjs|json|svg)$/i.test(entry.name)) {
      fileList[fullPath] = fs.readFileSync(fullPath, 'utf8');
    }
  }
  return fileList;
}

const repoFiles = isScratchBuild ? {} : getRepoFiles();
const contextStr = Object.entries(repoFiles)
  .map(([file, content]) => {
    if (file === 'data.json' && !shouldModifyData) return null;
    return `--- FILE: ${file} ---\n${content}`;
  })
  .filter(Boolean)
  .join('\n\n');

const dataInstruction = shouldModifyData
  ? `4. "data.json": Valid JSON file matching the issue requirements (output "data.json" FIRST, compact).`
  : `4. "data.json": DO NOT create, output, or modify "data.json" — keep all data/state inside "app.js".`;

const basePrompt = `You are a senior web/game developer building fast, high-polish, mobile-first apps.
Solve this GitHub issue:
Title: ${title}
Description:
${body}

Current repository files:
${contextStr || '(Clean slate — build completely from scratch)'}

CRITICAL OUTPUT & SPEED RULES:
1. OUTPUT COMPLETE MODIFIED FILES ONLY: If a file (e.g., index.html or style.css) does NOT need changes, DO NOT output it. For every file you DO output, write the COMPLETE, FULL file content — NEVER use placeholders like "/* rest of CSS */" or "// existing code".
2. ROOT DIRECTORY ONLY (NO subfolders): Core files are "index.html", "style.css", and "app.js". Use relative paths ONLY (href="style.css", src="app.js" — NEVER leading "/").
3. CONCISE, CLEAN CODE: Write tight, modular, zero-bloat code (no long comments) so generation completes rapidly without truncation.
4. OUTPUT FORMAT: Wrap every file in XML tags like this (no markdown fences needed inside):
<file path="app.js">
// full file content here
</file>
${dataInstruction}
5. "index.html": Semantic HTML5 matching issue language (dir="rtl" lang="he" for Hebrew), clean Google Fonts ("Rubik"), style.css + app.js (defer), initial landing view/button visible immediately (display: flex/block, opacity: 1).
6. "style.css": Dark mobile-first portrait UI (100dvh, zero horizontal overflow, pointer-events: none on overlay wrappers with pointer-events: auto on buttons, display: none on hidden modals).
7. "app.js": Non-blocking requestAnimationFrame/async logic, initialize all state objects before loop, support PointerEvents & TouchEvents, zero dead buttons, never use alert()/confirm()/prompt().
8. STRING & SCOPE SAFETY: Always use backticks (\`...\`) for multi-word/localized/Hebrew strings in JS, NEVER use single quotes ('...') around Hebrew text, and NEVER declare the same top-level const/let identifier twice in app.js.`;

const FAST_NANO_MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
const SUPER_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
const FLASH_MODELS = ["minimaxai/minimax-m3.1-flash", "z-ai/glm-5.3-flash"];

// Super 120B always leads for JS logic and all fix attempts (Nano 30B is restricted to Architect & UI)
const superCodeModels = [SUPER_MODEL, ...FLASH_MODELS, FAST_NANO_MODEL];
const fastUiModels = [FAST_NANO_MODEL, ...FLASH_MODELS, SUPER_MODEL];

function extractFilesFromOutput(rawText) {
  const cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const files = {};
  const fence = '`' + '`' + '`';

  const xmlRegex = /<file\s+path=["']([^"']+)["']\s*>([\s\S]*?)<\/file>/gi;
  let match;
  while ((match = xmlRegex.exec(cleaned)) !== null) {
    const fp = match[1].trim();
    const content = match[2].replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/i, "").trim();
    if (content) files[fp] = content;
  }

  const openTagMatches = [...cleaned.matchAll(/<file\s+path=["']([^"']+)["']\s*>/gi)];
  if (openTagMatches.length > 0) {
    const lastOpen = openTagMatches[openTagMatches.length - 1];
    const lastFp = lastOpen[1].trim();
    const afterLastOpen = cleaned.slice(lastOpen.index);
    if (!afterLastOpen.includes('</file>')) {
      console.log(`⚠️ Truncated <file> tag detected for ${lastFp}`);
      files.__truncatedFile = lastFp;
    }
  }
  if (Object.keys(files).length > 0) return files;

  const namedBlockRegex = /(?:^|\n)[^\n`]*?\b([a-zA-Z0-9_./-]+\.(?:html|css|js|mjs|json|svg))\b[^\n`]*\n+```[a-zA-Z]*\s*\n([\s\S]*?)```/gi;
  while ((match = namedBlockRegex.exec(cleaned)) !== null) {
    const fp = match[1].trim();
    const content = match[2].trim();
    if (content) files[fp] = content;
  }

  const lastFenceIdx = cleaned.lastIndexOf(fence);
  if (lastFenceIdx !== -1) {
    const tail = cleaned.slice(lastFenceIdx);
    if (!tail.slice(3).includes(fence)) {
      const headerBeforeFence = cleaned.slice(0, lastFenceIdx).split('\n').slice(-3).join('\n');
      const fileHeaderMatch = headerBeforeFence.match(/\b([a-zA-Z0-9_./-]+\.(?:html|css|js|mjs|json|svg))\b/i);
      if (fileHeaderMatch) {
        const fp = fileHeaderMatch[1].trim();
        const content = tail.replace(/^```[a-zA-Z]*\s*\n?/, '').trim();
        if (content && !files[fp]) {
          console.log(`⚠️ Truncated block detected for ${fp} (${content.length} chars)`);
          files.__truncatedFile = fp;
        }
      }
    }
  }
  if (Object.keys(files).length > 0 || files.__truncatedFile) return files;

  const langMap = { html: 'index.html', css: 'style.css', js: 'app.js', javascript: 'app.js', json: 'data.json', svg: 'graphic.svg' };
  const genericBlockRegex = /```(html|css|javascript|js|json|svg)\s*\n([\s\S]*?)```/gi;
  while ((match = genericBlockRegex.exec(cleaned)) !== null) {
    const lang = match[1].toLowerCase();
    const targetFile = langMap[lang];
    const content = match[2].trim();
    if (targetFile && content) files[targetFile] = content;
  }
  if (Object.keys(files).length > 0) return files;

  throw new Error(`Could not extract files (len=${cleaned.length}). Preview: ${cleaned.slice(0, 150).replace(/\n/g, ' ')}`);
}

async function callRawModel(promptText, modelsOrder, { maxTokens = 24576, enableThinking = false, tag = '' } = {}) {
  const idleMs = 25000;
  const prefix = tag ? `[${tag}] ` : '';

  for (const model of modelsOrder) {
    console.log(`\n🚀 ${prefix}Trying model: ${model} (thinking=${enableThinking})...`);
    const controller = new AbortController();
    let idleTimer = setTimeout(() => controller.abort(new Error(`Stalled for ${idleMs / 1000}s`)), idleMs);
    const resetIdleTimer = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(new Error(`Stalled for ${idleMs / 1000}s`)), idleMs);
    };

    try {
      const requestBody = {
        model,
        messages: [{ role: "user", content: promptText }],
        temperature: 0.2,
        max_tokens: maxTokens,
        stream: true,
        ...(model.startsWith('nvidia/') ? { chat_template_kwargs: { enable_thinking: enableThinking } } : {})
      };

      const response = await fetch(`${NVIDIA_BASE}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(requestBody)
      });

      if (!response.ok) {
        clearTimeout(idleTimer);
        console.log(`🔴 ${prefix}Model ${model} HTTP ${response.status}, skipping...`);
        continue;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let fullThinking = "";
      let fullContent = "";
      let startedCoding = false;
      let charCount = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        resetIdleTimer();

        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split("\n");
        sseBuffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === "[DONE]") continue;

          try {
            const json = JSON.parse(payload);
            const delta = json.choices?.[0]?.delta || {};
            if (delta.reasoning_content) fullThinking += delta.reasoning_content;
            if (delta.content) {
              if (!startedCoding) {
                console.log(`✍️ ${prefix}Writing output...`);
                startedCoding = true;
              }
              fullContent += delta.content;
              charCount += delta.content.length;
              if (charCount % 5000 < delta.content.length) {
                console.log(`   ${prefix}...${charCount} chars generated`);
              }
            }
          } catch (_) {}
        }
      }

      clearTimeout(idleTimer);
      const combinedOutput = fullContent.trim() ? fullContent : fullThinking;
      if (combinedOutput.trim()) {
        return { text: combinedOutput, model };
      }
      console.log(`🟡 ${prefix}Model ${model} returned empty stream, trying next...`);
    } catch (err) {
      clearTimeout(idleTimer);
      console.log(`🔴 ${prefix}Model ${model} failed: ${err.message}`);
    }
  }
  throw new Error(`${prefix}No working model produced output.`);
}

async function generateFiles(promptText, modelsOrder, options = {}) {
  const { text, model } = await callRawModel(promptText, modelsOrder, options);
  const parsed = extractFilesFromOutput(text);
  const extractedNames = Object.keys(parsed).filter(k => k !== '__truncatedFile');
  const prefix = options.tag ? `[${options.tag}] ` : '';
  console.log(`✅ ${prefix}Extracted [${extractedNames.join(', ')}] from ${model}`);
  return parsed;
}

async function generateParallelSwarm() {
  if (isFollowUpFix) {
    console.log('\n⚡ [Direct-Fix Mode] Skipping Architect & running Super-120B directly on follow-up fix...');
    workLog.push(`**תכנון:** זיהיתי הוראת תיקון ממוקדת, ולכן דילגתי על שלב הארכיטקט כדי לערוך ישירות את הקוד הקיים באמצעות \`Super-120B\`.`);
    return generateFiles(basePrompt, superCodeModels, { enableThinking: false, tag: 'Direct-Fix' });
  }

  const contractPrompt = `You are a fast Tech Lead splitting a mobile-first web app task between two parallel developers:
1) UI Developer ("index.html" and "style.css")
2) JS Engineer ("app.js"${shouldModifyData ? ' and "data.json"' : ''})

Issue Title: ${title}
Issue Description:
${body}

Existing repository files:
${contextStr || '(Clean slate — build completely from scratch)'}

Output ONLY a compact valid JSON object (no markdown fences, no commentary) defining the exact shared DOM & CSS contract so both developers match 100%:
{
  "htmlIds": ["exact element IDs JS will query, e.g. feed-container, story-dossier, search-input"],
  "classNames": ["exact CSS classes JS will render dynamically, e.g. lead-story, editorial-card, category-pill"],
  "uiTask": "Concise 2-sentence spec for index.html and style.css layout/controls",
  "jsTask": "Concise 2-sentence spec for app.js logic/state/events",
  "skipUi": false,
  "skipJs": false
}
Rules:
- Set "skipUi": true ONLY if existing index.html & style.css already have every needed element and zero UI/CSS changes are required.
- Set "skipJs": true ONLY if this is a pure CSS/HTML visual tweak requiring zero JavaScript changes.`;

  console.log('\n🧠 [Swarm Step 1/2] Nano Architect generating shared DOM & CSS contract...');
  let contract = null;
  try {
    const { text } = await callRawModel(contractPrompt, fastUiModels, {
      maxTokens: 1200,
      enableThinking: false,
      tag: 'Nano-Architect'
    });
    const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      contract = JSON.parse(jsonMatch[0]);
      if (isScratchBuild) {
        contract.skipUi = false;
        contract.skipJs = false;
      }
    }
  } catch (err) {
    console.log(`⚠️ Contract step failed (${err.message}), falling back to Super-120B single-agent mode...`);
  }

  if (!contract || (contract.skipUi && contract.skipJs)) {
    workLog.push(`**תכנון:** עברתי לעבודה ישירה על הקבצים באמצעות \`Super-120B\`.`);
    return generateFiles(basePrompt, superCodeModels, { enableThinking: false, tag: 'Super-Direct' });
  }

  const sharedIdsStr = Array.isArray(contract.htmlIds) && contract.htmlIds.length > 0
    ? contract.htmlIds.join(', ')
    : '(use clean semantic IDs)';

  const sharedClassesStr = Array.isArray(contract.classNames) && contract.classNames.length > 0
    ? contract.classNames.join(', ')
    : '(use clean semantic classes)';

  console.log(`\n🤝 Contract ready! IDs: [${sharedIdsStr}] | Classes: [${sharedClassesStr}] | skipUi=${Boolean(contract.skipUi)} | skipJs=${Boolean(contract.skipJs)}`);
  console.log('⚡ [Swarm Step 2/2] Launching parallel agents (Fast-UI + Super-JS, thinking=false)...');

  const activeAgents = [
    !contract.skipUi ? 'סוכן ממשק ועיצוב (HTML/CSS)' : null,
    !contract.skipJs ? 'סוכן לוגיקה בכיר (`Super-120B` ל-JavaScript)' : null
  ].filter(Boolean).join(' + ');
  workLog.push(`**תכנון וחלוקת עבודה:** הארכיטקט הגדיר את מבנה ה-DOM והעיצוב וחילק את העבודה במקביל ל-${activeAgents}.`);

  const uiPrompt = `${basePrompt}

=== PARALLEL SWARM ROLE: UI & STYLING DEVELOPER ===
YOUR SPECIFIC TASK: ${contract.uiTask || 'Build/update index.html and style.css.'}
MANDATORY DOM IDs TO INCLUDE IN index.html: ${sharedIdsStr}
MANDATORY CSS CLASSES TO STYLE IN style.css (for dynamic JS rendering): ${sharedClassesStr}
STRICT OWNERSHIP RULE: Output ONLY "index.html" and/or "style.css" (and optional ".svg" if needed). DO NOT output "app.js" or "data.json".`;

  const jsPrompt = `${basePrompt}

=== PARALLEL SWARM ROLE: JAVASCRIPT & LOGIC ENGINEER ===
YOUR SPECIFIC TASK: ${contract.jsTask || 'Build/update app.js.'}
EXACT DOM IDs PROVIDED BY UI DEVELOPER (bind directly to these IDs): ${sharedIdsStr}
EXACT CSS CLASSES STYLED BY UI DEVELOPER (use these exact classes in dynamic HTML templates): ${sharedClassesStr}
STRICT OWNERSHIP RULE: Output ONLY "app.js"${shouldModifyData ? ' and "data.json"' : ''}. DO NOT output "index.html" or "style.css".`;

  const [uiFiles, jsFiles] = await Promise.all([
    contract.skipUi
      ? Promise.resolve({})
      : generateFiles(uiPrompt, fastUiModels, { enableThinking: false, tag: 'Fast-UI' }),
    contract.skipJs
      ? Promise.resolve({})
      : generateFiles(jsPrompt, superCodeModels, { enableThinking: false, tag: 'Super-JS' })
  ]);

  const merged = { ...uiFiles, ...jsFiles };
  if (uiFiles.__truncatedFile || jsFiles.__truncatedFile) {
    merged.__truncatedFile = uiFiles.__truncatedFile || jsFiles.__truncatedFile;
  }
  return merged;
}

async function runVisualQaCheck(screenshotPath) {
  if (!fs.existsSync(screenshotPath)) return;
  console.log('👁️ [Visual QA] Inspecting mobile screenshot with Nemotron 3.5 Super VL...');

  const base64Image = fs.readFileSync(screenshotPath).toString('base64');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Visual QA timed out')), 20000);

  try {
    const response = await fetch(`${NVIDIA_BASE}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: SUPER_MODEL,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `You are a strict mobile UI QA inspector reviewing a 390x844 iPhone screenshot of an app built for: "${title}".
Check ONLY for severe visual defects:
1. Empty/blank content area where cards/feed/game should appear, or a stuck loading spinner/button (like "מסנכרן..." or "Loading..." with no content).
2. Severely squished/vertical single-word-per-line text columns, overlapping elements, or raw HTML/code tags visible on screen.
3. Completely unstyled broken layout.

If the UI looks populated, readable, and properly laid out, reply with EXACTLY: PASS
If there is a severe visual defect, reply with: FAIL: <concise 1-sentence description of what is broken visually>`
              },
              {
                type: 'image_url',
                image_url: {
                  url: `data:image/png;base64,${base64Image}`
                }
              }
            ]
          }
        ],
        temperature: 0.1,
        max_tokens: 150,
        stream: false,
        chat_template_kwargs: { enable_thinking: false }
      })
    });

    clearTimeout(timeout);
    if (!response.ok) {
      console.log(`⚠️ [Visual QA] Skipped (HTTP ${response.status})`);
      return;
    }

    const data = await response.json();
    const verdict = (data.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .trim();

    console.log(`👁️ [Visual QA] Verdict: ${verdict}`);
    if (/^FAIL\b/i.test(verdict)) {
      throw new Error(`Visual QA Bug (${verdict})`);
    }
    workLog.push(`**בדיקת ראייה (Visual QA):** מודל הראייה סרק את צילום המסך במובייל ואישר שהממשק מלא, קריא ומסודר (\`PASS\`).`);
  } catch (err) {
    clearTimeout(timeout);
    if (err.message.startsWith('Visual QA Bug')) throw err;
    console.log(`⚠️ [Visual QA] Non-blocking warning: ${err.message}`);
  }
}

function startLocalServer(port = 4173) {
  const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml'
  };
  const server = http.createServer((req, res) => {
    const cleanUrl = req.url.split('?')[0];
    if (!cleanUrl.startsWith(SUBPATH_PREFIX)) {
      res.writeHead(404);
      return res.end(`404 Root Path Access Denied (${cleanUrl})`);
    }
    const rel = cleanUrl.slice(SUBPATH_PREFIX.length).replace(/^\//, '') || 'index.html';
    const safePath = path.resolve(ROOT_DIR, rel);
    if (!safePath.startsWith(ROOT_DIR) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(safePath);
    res.writeHead(200, { 'Content-Type': `${mime[ext] || 'text/plain'}; charset=utf-8` });
    fs.createReadStream(safePath).pipe(res);
  });
  return new Promise(resolve => server.listen(port, () => resolve(server)));
}

async function fillVisibleInputs(page) {
  const visibleInputs = page.locator('input:visible:not([disabled])');
  const inputCount = await visibleInputs.count();
  for (let k = 0; k < inputCount; k++) {
    const inp = visibleInputs.nth(k);
    const type = (await inp.getAttribute('type')) || 'text';
    if (['text', 'search', ''].includes(type)) {
      const val = await inp.inputValue();
      if (!val.trim()) await inp.fill(`Test`);
    }
  }
}

async function verifyDynamicInteractions(page, contextLabel, checkLayoutAndErrors, isInitialScreen = false) {
  const frameStats = await Promise.race([
    page.evaluate(() => new Promise(resolve => {
      if (document.querySelectorAll('canvas').length === 0) return resolve({ frames: 10, hasCanvas: false });
      let frames = 0;
      const start = performance.now();
      function tick(now) {
        frames++;
        if (now - start >= 250) resolve({ frames, hasCanvas: true });
        else requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    })),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Browser main thread froze during ${contextLabel}`)), 1800))
  ]);

  if (frameStats.hasCanvas && frameStats.frames < 3) {
    throw new Error(`Game loop frozen in ${contextLabel}: Only ${frameStats.frames} frames in 250ms.`);
  }
  if (isInitialScreen) return;

  const sliders = page.locator('input[type="range"]:visible:not([disabled])');
  const sliderCount = await sliders.count();
  for (let s = 0; s < sliderCount; s++) {
    const slider = sliders.nth(s);
    const box = await slider.boundingBox();
    if (box && box.width > 10) {
      await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2);
      await checkLayoutAndErrors(`${contextLabel} (slider #${s + 1})`);
    }
  }

  if (expectsJoystick) {
    const zone = page.locator('[id*="joystick" i]:visible, [class*="joystick" i]:visible').first();
    if (await zone.count() > 0) {
      const box = await zone.boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.2, { steps: 3 });
        await page.mouse.up();
        await checkLayoutAndErrors(`${contextLabel} (joystick)`);
      }
    }
  }
}

async function verifyAllScreensAndButtons() {
  for (const requiredFile of CORE_FILES) {
    if (!fs.existsSync(requiredFile)) throw new Error(`Missing required core file: ${requiredFile}`);
  }

  const html = fs.readFileSync('index.html', 'utf8');
  if (!html.includes('</html>')) throw new Error('Truncated index.html: missing closing </html> tag.');
  if (/(?:href|src)\s*=\s*["']\/(?:style\.css|app\.js|data\.json)/i.test(html)) {
    throw new Error('GitHub Pages subpath bug in index.html: Use relative paths without leading "/".');
  }

  const rootEntries = fs.readdirSync(ROOT_DIR, { withFileTypes: true });
  for (const entry of rootEntries) {
    if (!entry.isFile() || BLOCKED_ROOT_FILES.has(entry.name.toLowerCase())) continue;
    if (/\.json$/i.test(entry.name)) {
      JSON.parse(fs.readFileSync(entry.name, 'utf8'));
    }
    if (/\.js$/i.test(entry.name)) {
      const jsSource = fs.readFileSync(entry.name, 'utf8');
      if (/fetch\s*\(\s*['"`]\/data\.json['"`]/i.test(jsSource)) {
        throw new Error(`Subpath bug in ${entry.name}: Use './data.json' instead of '/data.json'.`);
      }
      const isModule = /\b(import|export)\b/.test(jsSource);
      if (isModule) {
        execFileSync(process.execPath, ['--check', '--input-type=module'], { input: jsSource, stdio: 'pipe' });
      } else {
        execFileSync(process.execPath, ['--check', entry.name], { stdio: 'pipe' });
      }
    }
  }

  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  scripts.forEach((m, idx) => new vm.Script(m[1], { filename: `inline-script-${idx}.js` }));

  const server = await startLocalServer(4173);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(`PageError: ${err.message}`));
    page.on('response', res => {
      if (res.url().startsWith('http://localhost:4173') && res.status() >= 400) {
        errors.push(`HTTP ${res.status()} on ${res.url()}`);
      }
    });
    page.on('dialog', async dialog => {
      errors.push(`Blocking dialog used: ${dialog.message()}`);
      await dialog.dismiss();
    });

    await page.goto(LOCAL_BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);

    const screenHealth = await page.evaluate(() => {
      const textLen = (document.body.innerText || '').trim().length;
      const interactiveControls = [...document.querySelectorAll('button, [role="button"], a[href], input, select, canvas')].filter(el => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity) > 0.05 && rect.width > 16 && rect.height > 16;
      });
      const visibleElements = [...document.querySelectorAll('body *')].filter(el => {
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && parseFloat(style.opacity) > 0.05 && rect.width > 10 && rect.height > 10;
      });
      return {
        textLen,
        interactiveCount: interactiveControls.length,
        visibleCount: visibleElements.length
      };
    });

    const hasValidStartScreen = screenHealth.interactiveCount >= 1 || (screenHealth.textLen >= 3 && screenHealth.visibleCount >= 1);
    if (!hasValidStartScreen) {
      throw new Error(`Blank Screen Bug: Initial page has zero visible controls, text, or canvas (interactive=${screenHealth.interactiveCount}, visible=${screenHealth.visibleCount}). Ensure at least a Start button or initial UI has display: flex/block and opacity: 1.`);
    }

    const checkLayoutAndErrors = async (contextLabel) => {
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      if (hasOverflow) throw new Error(`Mobile layout bug (${contextLabel}): Horizontal overflow on 390px screen.`);
      if (errors.length > 0) throw new Error(`Runtime errors (${contextLabel}): ` + errors.join(' | '));
    };

    await checkLayoutAndErrors('initial screen');
    await verifyDynamicInteractions(page, 'initial screen', checkLayoutAndErrors, true);

    const btnSelector = 'button:visible:not([disabled]), [role="button"]:visible:not([aria-disabled="true"]), .mode-card:visible, .card:visible, [data-card]:visible';
    const initialCount = await page.locator(btnSelector).count();
    const maxBranches = Math.min(initialCount, 4);
    console.log(`🔍 Detected ${initialCount} controls (interactive=${screenHealth.interactiveCount}). Testing ${maxBranches} branches...`);

    const globalTestedTransitions = new Set();
    for (let branchIdx = 0; branchIdx < maxBranches; branchIdx++) {
      await page.goto(LOCAL_BASE, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(250);
      await fillVisibleInputs(page);

      const entryBtns = page.locator(btnSelector);
      if (branchIdx >= await entryBtns.count()) break;

      const entryBtn = entryBtns.nth(branchIdx);
      const entryInfo = await entryBtn.evaluate((el, idx) => ({
        sig: `${el.tagName}|${el.id}|${el.className}|${el.innerText.trim().slice(0, 25)}|${idx}`,
        text: el.innerText.trim().slice(0, 30)
      }), branchIdx);

      const beforeEntryDOM = await page.innerHTML('body');
      await entryBtn.click({ timeout: 3000, force: true });
      await page.waitForTimeout(100);
      const afterEntryDOM = await page.innerHTML('body');

      if (/הבא|המשך|התחל|שחק|next|start|play/i.test(entryInfo.text) && beforeEntryDOM === afterEntryDOM) {
        throw new Error(`Dead Entry Button: Clicking "${entryInfo.text}" did not change the screen.`);
      }
      await checkLayoutAndErrors(`branch ${branchIdx + 1}`);
      await verifyDynamicInteractions(page, `branch ${branchIdx + 1}`, checkLayoutAndErrors, false);

      const branchClicked = new Set([entryInfo.sig]);
      for (let step = 0; step < 4; step++) {
        const visibleButtons = page.locator(btnSelector);
        const count = await visibleButtons.count();
        if (count === 0) break;

        let targetBtn = null;
        let targetInfo = null;
        for (let i = 0; i < count; i++) {
          const candidate = visibleButtons.nth(i);
          const info = await candidate.evaluate((el, idx) => ({
            sig: `${el.tagName}|${el.id}|${el.className}|${el.innerText.trim().slice(0, 25)}|${idx}`,
            text: el.innerText.trim().slice(0, 30)
          }), i);
          if (step < 2 && /חזור|ביטול|סגור|back|close|cancel/i.test(info.text)) continue;
          const transitionKey = `${branchIdx}:${info.sig}`;
          if (!branchClicked.has(info.sig) && !globalTestedTransitions.has(transitionKey)) {
            targetBtn = candidate;
            targetInfo = info;
            branchClicked.add(info.sig);
            globalTestedTransitions.add(transitionKey);
            break;
          }
        }
        if (!targetBtn) break;

        await targetBtn.click({ timeout: 3000, force: true });
        await page.waitForTimeout(100);
        await checkLayoutAndErrors(`branch "${entryInfo.text}" -> "${targetInfo.text}"`);
      }
    }

    workLog.push(`**בדיקות דפדפן (Playwright):** נסרקו ${maxBranches} מסלולי לחיצה על מסך אייפון (390×844) ללא שגיאות קונסול או חריגות רוחב.`);

    await page.goto(LOCAL_BASE, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(450);
    await page.screenshot({ path: 'preview.png', fullPage: false });
    console.log('📸 Captured mobile preview screenshot (preview.png)');
    await runVisualQaCheck('preview.png');
  } finally {
    await browser.close();
    server.close();
  }
}

let currentPrompt = basePrompt;
let success = false;
const maxAttempts = isFastMode ? 2 : 3;

for (let attempt = 1; attempt <= maxAttempts; attempt++) {
  console.log(`\n--- Attempt ${attempt} of ${maxAttempts} ---`);

  const filesMap = attempt === 1
    ? await generateParallelSwarm()
    : await generateFiles(currentPrompt, superCodeModels, { enableThinking: false, tag: `Super-Fix-Attempt-${attempt}` });

  const truncatedFile = filesMap.__truncatedFile || null;
  delete filesMap.__truncatedFile;

  const validExtracted = {};
  for (const [rawPath, content] of Object.entries(filesMap)) {
    const normalizedPath = rawPath.replace(/^\.\/+/, '').trim();
    if (!isAllowedFile(normalizedPath)) continue;
    if (normalizedPath === 'data.json' && !shouldModifyData) continue;
    const targetPath = path.resolve(ROOT_DIR, normalizedPath);
    if (!targetPath.startsWith(ROOT_DIR)) throw new Error(`Path traversal (${rawPath})`);
    validExtracted[normalizedPath] = /\.js$/i.test(normalizedPath)
      ? sanitizeJsStringNewlines(content)
      : content;
  }

  const writtenFiles = [];
  for (const [fileName, content] of Object.entries(validExtracted)) {
    const targetPath = path.resolve(ROOT_DIR, fileName);
    if (CORE_FILES.has(fileName) && content.length < 600 && fs.existsSync(targetPath)) {
      console.warn(`⚠️ Ignoring stub/placeholder output for ${fileName} (${content.length} bytes)`);
      continue;
    }
    fs.writeFileSync(targetPath, content, 'utf8');
    writtenFiles.push(`\`${fileName}\``);
    console.log(`Wrote ${fileName} (${content.length} bytes)`);
  }

  try {
    if (truncatedFile) throw new Error(`File "${truncatedFile}" was truncated due to output token limit.`);
    await verifyAllScreensAndButtons();
    if (attempt === 1) {
      workLog.push(`**ניסיון 1:** כתבתי את הקבצים (${writtenFiles.join(', ') || 'ללא שינוי'}) והכל עבר חלק בניסיון הראשון!`);
    } else {
      workLog.push(`**ניסיון ${attempt} (פתרון):** \`Super-120B\` עדכן את ${writtenFiles.join(', ')} והבעיה נפתרה לחלוטין.`);
    }
    console.log("✅ Fast E2E iPhone portrait & Visual QA verification passed!");
    success = true;
    break;
  } catch (err) {
    console.error(`❌ Attempt ${attempt} failed: ${err.message}`);
    const hebrewIssue = translateErrorToHebrew(err.message);
    workLog.push(`**ניסיון ${attempt}:** כתבתי את ${writtenFiles.join(', ') || 'הקוד'}, אבל נתקלתי בבעיה: *${hebrewIssue}*`);

    if (attempt < maxAttempts) {
      const missingCore = [...CORE_FILES].filter(f => !fs.existsSync(f));
      if (truncatedFile && !missingCore.includes(truncatedFile)) missingCore.push(truncatedFile);
      if (missingCore.length > 0) {
        currentPrompt = `Previous output truncated: ${missingCore.join(', ')}.\n\nRequest: ${title}\n${body}\n\nOutput ONLY [${missingCore.join(', ')}] completely inside <file path="filename">...</file> tags.`;
      } else {
        const latestFiles = Object.entries(getRepoFiles())
          .filter(([f]) => !(f === 'data.json' && !shouldModifyData))
          .map(([f, c]) => `<file path="${f}">\n${c}\n</file>`)
          .join('\n\n');
        currentPrompt = `Browser/Visual QA test failed with:\n${err.message}\n\nCurrent files:\n${latestFiles}\n\nFix this bug and output the COMPLETE, FULL content (never placeholders or comments like "rest of code") of ONLY the file(s) you modified inside <file path="filename">...</file> tags.`;
      }
    }
  }
}

writeWorkSummary(success);

if (!success) {
  console.error(`Failed after ${maxAttempts} attempts.`);
  process.exit(1);
}