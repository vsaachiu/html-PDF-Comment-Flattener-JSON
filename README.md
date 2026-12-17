# PDF Comment Extractor

Extract a PDF's text with its comments inline for an AI tool. The PDF is read locally in your browser; it is not uploaded. PDF.js is loaded from Cloudflare's CDN, so an internet connection is required. No AI service is contacted.

## Run

In this folder, run:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000>, choose an annotated PDF (such as `inputs/test1.pdf`), then copy or download the annotated text or JSON. Stop the server with Ctrl+C.

The page also offers a copyable, downloadable [LLM skills guide](./llm-skills.md) to share alongside the JSON export. It explains the schema, comment locations, and extraction limitations.

## Host on GitHub Pages

Push the app files to a GitHub repository. In the repository's **Settings → Pages**, choose **Deploy from a branch**, select the branch containing the app and the `/ (root)` folder, then save. GitHub will display the published URL after deployment.

The `.gitignore` allows only the app files and this documentation; inputs, exports, and tests remain local. Add any new files you intend to publish to the allowlist. Git ignore rules do not remove files already tracked, and force-adding files bypasses them. Review changes before pushing, especially in public repositories.

GitHub Pages serves the app over HTTPS; the browser loads PDF.js from Cloudflare, so visitors need internet access. PDF processing remains local in the browser.

## Output

The text export contains every page's extracted text with comment blocks inserted after the related passage. The JSON export contains `pages`, each with the original extracted `text`, an `annotated_text` version, and a `text_available` flag. Its `comments` array includes the page, annotation type, author, comment, approximate highlighted and nearby text, PDF annotation ID, reply reference when present, PDF date strings, and position in PDF coordinates. These details depend on what the PDF contains. Comment text is preserved as stored, including any author prefix.

Each comment's `anchor` identifies a half-open range `[start, end)` in its page's `text`, measured in JavaScript UTF-16 code units. `insert_at` is the offset where its comment block is inserted; it moves to the end of a word if necessary to avoid interrupting it. `highlight_overlap` estimates the highlighted range; `nearest_text` identifies a nearby text item for a note, not necessarily its exact target; `reply_to_annotation` inherits a same-page parent comment's location. A null anchor means no reliable location was found: the comment appears at the end of its page, labeled as unplaced. Comment blocks in `annotated_text` include their ID, placement method and metadata.

Text extraction and positioning are approximate: PDFs do not reliably preserve word boundaries or reading order. A highlighted passage can start or end inside a word because PDF.js does not provide character-level positions. Rotated text is included in the extracted text but not used for geometric matching; scanned pages may have no extractable text. Verify the text and locations against the original, especially for multi-column layouts or unusual fonts. The tool excludes markup without comment text and suppresses a common duplicated note icon when its text, author, and position match a highlight; ambiguous duplicates may remain. Cross-page replies are not automatically linked to a parent's location. Password-protected or malformed files may fail to open.

If you have the local tests, run them with `node --test tests/*.test.mjs`. They are not included in the repository.
