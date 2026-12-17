import { extractComments } from "./extractor.mjs";

const PDFJS_VERSION = "4.10.38";
const PDFJS_BASE = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}`;
const input = document.querySelector("#file-input");
const dropZone = document.querySelector("#drop-zone");
const status = document.querySelector("#status");
const results = document.querySelector("#results");
const comments = document.querySelector("#comments");
const documentPages = document.querySelector("#document-pages");
const jsonView = document.querySelector("#json");
const skillContent = document.querySelector("#skill-content");
const skillStatus = document.querySelector("#skill-status");
const copySkill = document.querySelector("#copy-skill");
let output = null;
let pdfjsPromise;
let operation = 0;

async function loadSkill() {
  try {
    const response = await fetch("./llm-skills.md");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    skillContent.textContent = await response.text();
    copySkill.disabled = false;
    skillStatus.textContent = "Copy or download this guide to share with your AI assistant.";
  } catch (error) {
    skillStatus.textContent = `Could not load the Markdown guide: ${error.message}. Make sure the app is served over HTTP and llm-skills.md is available.`;
    skillStatus.classList.add("error");
  }
}

copySkill.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(skillContent.textContent);
    skillStatus.textContent = "Markdown guide copied to clipboard.";
    skillStatus.classList.remove("error");
  } catch (error) {
    skillStatus.textContent = `Could not copy the guide: ${error.message}. Use Download .md instead.`;
    skillStatus.classList.add("error");
  }
});
loadSkill();

function setStatus(message, error = false) {
  status.textContent = message;
  status.classList.toggle("error", error);
}

function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(`${PDFJS_BASE}/pdf.min.mjs`).then(pdfjs => {
      pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/pdf.worker.min.mjs`;
      return pdfjs;
    }).catch(error => {
      pdfjsPromise = null;
      throw new Error(`Could not load PDF.js. Check your internet connection and reload the page. (${error.message})`);
    });
  }
  return pdfjsPromise;
}

function commentCard(comment, inline = false) {
  const card = document.createElement("article");
  card.className = inline ? "inline-comment" : "comment";
  const meta = document.createElement("div");
  meta.className = "meta";
  const page = document.createElement("span");
  page.className = "page";
  page.textContent = `Page ${comment.page}`;
  const details = document.createElement("span");
  const placement = {
    highlight_overlap: "Approximate highlight",
    nearest_text: "Near this text",
    reply_to_annotation: "Reply",
  }[comment.anchor?.method] || "Location unknown";
  details.textContent = [comment.type, comment.author, placement].filter(Boolean).join(" · ");
  meta.append(page, details);
  const text = document.createElement("p");
  text.className = "comment-text";
  text.textContent = comment.comment;
  card.append(meta, text);
  for (const [label, value] of [["Highlighted text (approx.)", comment.highlighted_text], ["Nearby text", inline ? null : comment.nearby_text]]) {
    if (!value) continue;
    const context = document.createElement("p");
    context.className = "context";
    const title = document.createElement("strong");
    title.textContent = label;
    context.append(title, document.createTextNode(value));
    card.append(context);
  }
  return card;
}

function render(data) {
  document.querySelector("#summary").textContent =
    `${data.document.file_name} · ${data.document.page_count} pages · ${data.comments.length} comments`;
  comments.replaceChildren();
  documentPages.replaceChildren();
  for (const page of data.pages) {
    const section = document.createElement("section");
    section.className = "document-page";
    const title = document.createElement("h3");
    title.textContent = `Page ${page.page}`;
    const body = document.createElement("div");
    body.className = "page-text";
    if (!page.text_available) {
      const warning = document.createElement("span");
      warning.className = "unplaced-heading";
      warning.textContent = "No extractable text on this page.";
      body.append(warning);
    }
    const pageComments = data.comments.filter(comment => comment.page === page.page);
    const placed = pageComments.filter(comment => comment.anchor)
      .sort((a, b) => a.anchor.insert_at - b.anchor.insert_at || a.anchor.start - b.anchor.start);
    let offset = 0;
    for (const comment of placed) {
      body.append(document.createTextNode(page.text.slice(offset, comment.anchor.insert_at)), commentCard(comment, true));
      offset = comment.anchor.insert_at;
    }
    body.append(document.createTextNode(page.text.slice(offset)));
    const unplaced = pageComments.filter(comment => !comment.anchor);
    if (unplaced.length) {
      const heading = document.createElement("span");
      heading.className = "unplaced-heading";
      heading.textContent = "Comments without a reliable text location";
      body.append(heading);
      for (const comment of unplaced) body.append(commentCard(comment, true));
    }
    section.append(title, body);
    documentPages.append(section);
  }
  if (!data.comments.length) {
    const empty = document.createElement("p");
    empty.textContent = "No text comments were found in this PDF.";
    comments.append(empty);
  }
  for (const comment of data.comments) comments.append(commentCard(comment));
  jsonView.textContent = JSON.stringify(data, null, 2);
  results.hidden = false;
}

async function openFile(file) {
  if (!file) return;
  const current = ++operation;
  output = null;
  results.hidden = true;
  if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
    setStatus("Choose a PDF file to continue.", true);
    return;
  }
  let loadingTask;
  try {
    setStatus("Loading PDF reader…");
    const pdfjs = await loadPdfJs();
    const bytes = await file.arrayBuffer();
    if (current !== operation) return;
    loadingTask = pdfjs.getDocument({ data: bytes });
    const pdf = await loadingTask.promise;
    const data = await extractComments(pdf, file.name, (page, total) => {
      if (current === operation) setStatus(`Reading page ${page} of ${total}…`);
    });
    if (current !== operation) return;
    output = data;
    render(data);
    setStatus(`Finished. Found ${data.comments.length} comments.`);
  } catch (error) {
    if (current === operation) setStatus(`Could not extract comments: ${error.message}`, true);
  } finally {
    if (loadingTask) await loadingTask.destroy();
  }
}

input.addEventListener("change", () => {
  openFile(input.files[0]);
  input.value = "";
});
for (const event of ["dragenter", "dragover"]) {
  dropZone.addEventListener(event, e => { e.preventDefault(); dropZone.classList.add("dragging"); });
}
for (const event of ["dragleave", "drop"]) {
  dropZone.addEventListener(event, e => { e.preventDefault(); dropZone.classList.remove("dragging"); });
}
dropZone.addEventListener("drop", event => openFile(event.dataTransfer.files[0]));

function documentText() {
  return output.pages.map(page => `--- Page ${page.page} ---\n${page.annotated_text}`).join("\n\n");
}

async function copy(value, label) {
  try {
    await navigator.clipboard.writeText(value);
    setStatus(`${label} copied to clipboard.`);
  } catch (error) {
    setStatus(`Could not copy ${label.toLowerCase()}: ${error.message}. Use Download instead.`, true);
  }
}

function download(value, extension, type) {
  const blob = new Blob([value], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${output.document.file_name.replace(/\.pdf$/i, "")}-annotated.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(`${extension.toUpperCase()} download started.`);
}

document.querySelector("#copy-text").addEventListener("click", () => copy(documentText(), "Text"));
document.querySelector("#download-text").addEventListener("click", () => download(documentText(), "txt", "text/plain;charset=utf-8"));
document.querySelector("#copy").addEventListener("click", () => copy(JSON.stringify(output, null, 2), "JSON"));
document.querySelector("#download").addEventListener("click", () => download(JSON.stringify(output, null, 2), "json", "application/json"));
