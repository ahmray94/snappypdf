export const HELP_GUIDE_VERSION = "1.7.0";

export type HelpCategoryId =
  | "merge"
  | "print"
  | "pdf"
  | "scan"
  | "office"
  | "workspace";

export interface HelpFeatureCard {
  id: string;
  category: HelpCategoryId;
  title: string;
  badge?: string;
  accent: string;
  iconName:
    | "files"
    | "folder"
    | "printer"
    | "layers"
    | "stamp"
    | "pen"
    | "lock"
    | "scan"
    | "convert"
    | "word"
    | "excel"
    | "pptx"
    | "tiff"
    | "notes"
    | "split"
    | "palette"
    | "refresh"
    | "keyboard"
    | "compare"
    | "templates";
  summary: string;
  flowSteps?: string[];
  bullets?: Array<{ label: string; detail: string; shortcut?: string }>;
  tip?: string;
}

export interface HelpCategoryMeta {
  id: HelpCategoryId;
  label: string;
  shortLabel: string;
  description: string;
}

export const HELP_CATEGORIES: HelpCategoryMeta[] = [
  {
    id: "merge",
    label: "Merge & Quick Actions",
    shortLabel: "Merge & Drop",
    description: "Drag-and-drop 10+ PDFs, Windows Explorer right-click shortcuts, and combining folders.",
  },
  {
    id: "print",
    label: "Smart Print Studio",
    shortLabel: "Print Studio",
    description: "Page ranges, 2-up/4-up handouts, toner-saver grayscale & B&W, and packet printing.",
  },
  {
    id: "pdf",
    label: "PDF Edit, Stamps & Sign",
    shortLabel: "PDF & Stamps",
    description: "Checkmarks, text boxes, smart snap, forms, redaction, signatures, split & protect.",
  },
  {
    id: "scan",
    label: "Scan, OCR & Convert",
    shortLabel: "Scan & OCR",
    description: "Direct Windows scanner, offline OCR, and two-way PDF ↔ Word / Excel / Images.",
  },
  {
    id: "office",
    label: "Office Suite & Fax",
    shortLabel: "Office Suite",
    description: "Built-in editors for Word, Excel, PowerPoint, Multi-Page TIFF/Fax, Images & Notes.",
  },
  {
    id: "workspace",
    label: "Themes, Tips & Shortcuts",
    shortLabel: "Themes & Keys",
    description: "Split View, Color Palettes, Zen Mode, Command Bar, auto-updates, and shortcuts.",
  },
];

export const HELP_CARDS: HelpFeatureCard[] = [
  // ── MERGE & QUICK ACTIONS ──
  {
    id: "drag-drop-merge",
    category: "merge",
    title: "Drag & Drop 10+ PDFs & Smart Packet Builder",
    badge: "Updated in v1.7",
    accent: "#e11d48",
    iconName: "files",
    summary:
      "Have 10 or more PDFs to combine and print? Select them all in Windows Explorer and drop them right onto your open PDF window — optionally generating Bookmarks, a Table of Contents cover page, and continuous page numbers.",
    flowSteps: [
      "Open 1st PDF",
      "Select 10+ files in Explorer",
      "Drag & drop onto window",
      "Pick TOC / Bookmarks / Page #",
      "Click Merge or Merge & Print",
    ],
    bullets: [
      {
        label: "Zero-Click Auto-Merge",
        detail: "Check 'Always merge dropped files straight into the open PDF' once — future drops merge immediately with no popup.",
      },
      {
        label: "Mix Any File Types",
        detail: "Drop PDFs alongside PNG/JPG scans, TIFF faxes, Word, Excel, or PowerPoint files — non-PDFs convert automatically.",
      },
      {
        label: "Multi-Folder Queue",
        detail: "Need files from two folders? Drag a second batch while the merge popup is open to add them to the same list.",
      },
      {
        label: "Single-Step Undo",
        detail: "Dropped the wrong batch? Press Ctrl+Z once to undo the entire merge cleanly.",
        shortcut: "Ctrl+Z",
      },
    ],
    tip: "You can turn 'Auto-Merge Dropped Files' ON or OFF anytime inside the PDF Tools menu.",
  },
  {
    id: "explorer-right-click",
    category: "merge",
    title: "Windows Explorer Right-Click Quick Actions",
    badge: "New in v0.9",
    accent: "#2563eb",
    iconName: "folder",
    summary:
      "Combine, print, convert, or compress files straight from any Windows folder — without even opening SnappyPDF first.",
    flowSteps: [
      "Select 1–100 files in folder",
      "Right-Click → SnappyPDF",
      "Pick Combine / Print / Convert / Compress",
    ],
    bullets: [
      {
        label: "Combine into One PDF",
        detail: "Gathers all selected files into one naturally ordered PDF tab inside a single window.",
      },
      {
        label: "Combine & Print...",
        detail: "Combines all selected files and opens Smart Print Studio right away.",
      },
      {
        label: "Convert to PDF",
        detail: "Turns selected Word, Excel, PowerPoint, TIFF, Image, or Text files straight into PDFs.",
      },
      {
        label: "Compress PDF...",
        detail: "Opens your PDF and immediately brings up the Compress / Shrink dialog.",
      },
    ],
    tip: "On Windows 11, click 'Show more options' (or Shift + Right-Click). Portable .exe users can enable this menu in 1 click inside the Palette / Appearance settings.",
  },
  {
    id: "batch-combine",
    category: "merge",
    title: "Batch Combine Entire Folders",
    accent: "#7c3aed",
    iconName: "layers",
    summary:
      "Click Batch on the top bar to queue whole folders of PDFs, faxes, images, and Office docs to merge into one PDF or convert each separately.",
    flowSteps: ["Click Batch", "Add Folder or Files", "Sort 1–10 / Reorder", "Combine or Batch Convert"],
  },

  // ── SMART PRINT STUDIO ──
  {
    id: "smart-print-studio",
    category: "print",
    title: "Smart Print Studio & Packet Printing",
    badge: "New in v0.9",
    accent: "#0d9488",
    iconName: "printer",
    summary:
      "Press Ctrl+P or click the Print button on any PDF to preview exact sheets before wasting paper or color ink.",
    flowSteps: ["Press Ctrl+P", "Pick Pages & Layout", "Check Live Sheet Preview", "Click Print Sheets"],
    bullets: [
      {
        label: "Page Ranges & Subsets",
        detail: "Print All, Current Page, Sidebar Selected Pages, or Custom Ranges (like 1-4, 7, 10-15) — plus Odd/Even only and Reverse Order.",
      },
      {
        label: "2-up & 4-up Handouts",
        detail: "Fit 2 or 4 pages onto each sheet with optional crisp page borders (auto-rotates 2-up portrait sheets to landscape).",
      },
      {
        label: "Toner-Saver Modes",
        detail: "Switch between Color, Grayscale (saves color ink), or Crisp B&W (turns dingy scanned backgrounds pure white).",
      },
      {
        label: "Clean vs. Annotated Copy",
        detail: "Toggle 'Include stamps ([✓]/[✗]), notes, forms & watermarks' off whenever you need a clean original printout.",
      },
      {
        label: "Save Layout as PDF",
        detail: "Export your exact 2-up or Grayscale print packet as a new PDF tab to email or archive.",
      },
    ],
    tip: "SnappyPDF remembers your preferred paper size (Letter / Legal / A4), toner mode, and layout for next time.",
  },

  // ── PDF EDIT, STAMPS & SIGN ──
  {
    id: "review-tracker-sticky-notes",
    category: "pdf",
    title: "Checklist & Review Tracker + Collapsible Sticky Notes",
    badge: "New in v0.9.5",
    accent: "#2563eb",
    iconName: "stamp",
    summary:
      "Track every finished [✓], unfinished [✗], In Progress stamp, and Sticky Note comment across an entire multi-page PDF packet in one sidebar.",
    flowSteps: [
      "Stamp [✓] / [✗] or press N for Sticky Note",
      "Click Review in top bar",
      "Filter by Done / Open ✗ / Notes",
      "Click any item to jump to page",
    ],
    bullets: [
      {
        label: "Live Multi-Page Tally",
        detail: "See instant counts (✓ Done, ✗ Open, ⏱ In Progress, 📝 Notes) right on the Review button and inside the Review sidebar.",
      },
      {
        label: "Collapsible Sticky Notes (N)",
        detail: "Drop movable color-coded note pins without covering document text. Click a pin to read, edit, resolve, or collapse.",
        shortcut: "N",
      },
      {
        label: "Print With or Without Sticky Notes",
        detail: "In Smart Print Studio (Ctrl+P), toggle 'Print Sticky Note comment pins & popups' on or off independently of your stamps.",
      },
    ],
  },
  {
    id: "quick-stamps-snap",
    category: "pdf",
    title: "Quick Checklist Stamps, Stamp Size & Saved Library",
    badge: "Updated in v1.3.1",
    accent: "#16a34a",
    iconName: "stamp",
    summary:
      "Check off long lists in seconds, set your preferred stamp size once and forget it, save custom text & logo stamps permanently, and auto-align everything with page lines.",
    flowSteps: ["Click [✓], [✗], or Stamp", "Set Default Stamp Size (40–180%)", "Smart Snap aligns to line", "Click to place (Esc when done)"],
    bullets: [
      {
        label: "Set-and-Forget Stamp Size",
        detail: "Adjust the Stamp Size slider or presets (60%–150%) right inside the Stamp Library or the bottom toolbar — saved automatically for all future stamps.",
      },
      {
        label: "Compact IN PROGRESS Stamp",
        detail: "Now sized cleanly to fit right beside checklist rows and status boxes without crowding the page.",
      },
      {
        label: "[✓] Check Box & [✗] X Box",
        detail: "Stay active after each click so you can rapidly stamp down an entire checklist. Press Esc when finished.",
      },
      {
        label: "Permanent Saved Stamp Library",
        detail: "Save custom text stamps (e.g. 'ENTERED IN QUICKBOOKS', 'FAXED') with live auto-date OR save PNG/JPG company logos & seals permanently.",
      },
      {
        label: "Smart Layout Snap (Magnet)",
        detail: "Automatically aligns stamps, notes, and text boxes with text baselines, margins, and nearby marks. Click Snap to toggle off, or hold Alt.",
        shortcut: "Hold Alt",
      },
    ],
  },
  {
    id: "text-edit-annotate",
    category: "pdf",
    title: "Add Text, Edit Existing Text, Draw & Redact",
    accent: "#e11d48",
    iconName: "pen",
    summary:
      "Use the floating bottom toolbar to write, highlight, edit existing PDF text, draw shapes, or permanently black out sensitive info.",
    bullets: [
      {
        label: "Single-Line Auto-Expanding Text",
        detail: "Press T and click anywhere — text boxes automatically widen on one crisp sentence as you type, with inline font/size/color controls.",
        shortcut: "T",
      },
      {
        label: "Click-to-Edit Existing PDF Text",
        detail: "Press E and click any existing text line to replace it in place, or drag a clean whiteout box.",
        shortcut: "E",
      },
      {
        label: "Pen, Highlighter & Swipe-Erase",
        detail: "Smooth freehand Pen (P), semi-transparent Highlighter (M), Shapes, and swipe-to-erase (X).",
        shortcut: "P / M / X",
      },
      {
        label: "Permanent Redact & Fillable Forms",
        detail: "Press R to permanently redact sensitive fields, or click directly into interactive PDF form fields to type & check boxes.",
        shortcut: "R",
      },
    ],
  },
  {
    id: "visual-pdf-compare",
    category: "pdf",
    title: "Visual PDF Compare — Spot the Changes",
    badge: "New in v1.0",
    accent: "#db2777",
    iconName: "compare",
    summary:
      "Compare two versions of a contract, invoice, or form side-by-side and as a Red/Blue pixel overlay — even on scanned PDFs.",
    flowSteps: [
      "Open Tools → Compare PDF (or Home)",
      "Pick Original (A) & Revised (B)",
      "Click Compare Now",
      "Filter to Changed Pages & Export Diff PDF",
    ],
    bullets: [
      {
        label: "Red / Blue Visual Overlay",
        detail: "Deleted content glows Red and added/changed details glow Blue over a calm grayscale background.",
      },
      {
        label: "Side-by-Side & Text Changes",
        detail: "Switch instantly between Visual Overlay, Side-by-Side pages, and a line-by-line + / − Text Diff list.",
      },
      {
        label: "Export Visual Diff Report",
        detail: "Click Export Visual Diff PDF to save or print the highlighted diff pages for your team.",
      },
    ],
  },
  {
    id: "pdf-crop-deskew-resize",
    category: "pdf",
    title: "PDF Page Crop, Auto-Deskew & Uniform Page Size",
    badge: "New in v1.4",
    accent: "#0d9488",
    iconName: "layers",
    summary:
      "Open Tools → Crop, Deskew & Resize Pages to trim margins, straighten crooked scans, or normalize mixed merged PDFs onto uniform Letter, Legal, or A4.",
    flowSteps: ["Open Tools → Crop, Deskew & Resize", "Adjust live preview or Auto-Detect Tilt", "Choose scope (All / Odd / Even / Range)", "Save cleanly to new tab"],
    bullets: [
      {
        label: "Lossless Vector Crop",
        detail: "Includes quick presets (5% Margins, 4×6 Shipping Label, Top Half, Bottom Half) with live shaded mask preview.",
      },
      {
        label: "Uniform Page Size Normalizer",
        detail: "Standardize receipts, scans, and mixed Letter/A4 packets onto one consistent paper size before printing — preserving landscape pages.",
      },
      {
        label: "Auto-Deskew & Scan Cleanup",
        detail: "Auto-detects tilted scanned pages, straightens them, and whitens dingy gray scanner backgrounds.",
      },
    ],
  },
  {
    id: "signature-vault-finder",
    category: "pdf",
    title: "Signature & Initials Vault + Find Signature Lines",
    badge: "New in v1.4",
    accent: "#7c3aed",
    iconName: "pen",
    summary:
      "Store up to 12 reusable signatures & initials permanently (Draw, Type with 3 styles, or Upload PNG/JPG) and jump straight to every signature line in long contracts.",
    bullets: [
      {
        label: "Multi-Signature & Initials Vault",
        detail: "Save Full Signature, Initials, Manager Sign-Off, and optional date-stamped typed signatures right inside the Signature modal.",
      },
      {
        label: "Find Signature Lines",
        detail: "Open Tools → Find Signature Lines to scan every page for 'Signature:', 'Sign Here', or 'Initials' and jump straight to each line.",
      },
    ],
  },
  {
    id: "organize-sign-protect",
    category: "pdf",
    title: "Organize Pages, Sign, Compress & Protect",
    accent: "#d97706",
    iconName: "lock",
    summary:
      "Open the Pages sidebar (Ctrl+B) or Tools menu for full Acrobat-grade document control.",
    bullets: [
      {
        label: "Page Organizer & Bookmarks",
        detail: "Drag thumbnails to reorder, Ctrl+Click or Shift+Click multiple pages to rotate/delete/extract, or jump via PDF Bookmarks.",
        shortcut: "Ctrl+B",
      },
      {
        label: "Split, Watermark & Page Numbers",
        detail: "Split by custom ranges (1-3, 4-10) or every N pages; add diagonal watermarks and 'Page X of Y' footers.",
      },
      {
        label: "Compress, AES-256 Lock & Permanent Redaction",
        detail: "Shrink huge scanned PDFs for email, encrypt with modern AES-256 (PDF 2.0) security, permanently burn out redacted content, or scrub metadata.",
      },
      {
        label: "Handwritten & Digital Certificate Signatures",
        detail: "Draw/type reusable visual signatures OR apply cryptographic PFX/PKCS#7 digital signatures (with built-in certificate generator).",
      },
    ],
  },

  // ── SCAN, OCR & TWO-WAY CONVERT ──
  {
    id: "direct-scanner",
    category: "scan",
    title: "Direct Windows Scanner → Searchable PDF",
    accent: "#0284c7",
    iconName: "scan",
    summary:
      "Click Scan on the Home screen or top bar to pull pages straight from any office flatbed or feeder scanner with zero extra drivers.",
    flowSteps: ["Click Scan", "Pick Flatbed or Feeder", "Auto-Clean & Deskew", "Offline OCR → Searchable PDF"],
    bullets: [
      {
        label: "Multi-Page ADF Feeder Support",
        detail: "Scan an entire stack of paper directly into one multi-page PDF.",
      },
      {
        label: "Built-In Cleanup",
        detail: "Auto-straightens crooked scans and brightens paper backgrounds before saving.",
      },
    ],
  },
  {
    id: "ocr-two-way-convert",
    category: "scan",
    title: "Offline OCR & Two-Way PDF Conversions",
    accent: "#7c3aed",
    iconName: "convert",
    summary:
      "Turn scanned pages into selectable text, or convert any PDF back into an editable Word document, Excel spreadsheet, or PNG/JPG images.",
    bullets: [
      {
        label: "100% Offline Windows OCR",
        detail: "Click OCR on any scanned PDF or TIFF fax to copy text or bake an invisible searchable text layer into the PDF.",
      },
      {
        label: "PDF → Editable Word (.docx)",
        detail: "Open Tools → Convert PDF → Word to extract paragraphs and headings straight into the Word editor (works on scans via OCR!).",
      },
      {
        label: "PDF → Editable Excel (.xlsx)",
        detail: "Open Tools → Convert PDF → Excel to detect invoice/statement rows & columns straight into the Excel editor.",
      },
      {
        label: "PDF → PNG / JPG Images",
        detail: "Export selected pages or all pages at 150, 200, or 300 DPI straight to a folder.",
      },
    ],
  },

  // ── OFFICE SUITE & FAX ──
  {
    id: "office-templates-autofill",
    category: "office",
    title: "Office Templates & One-Click Form Auto-Fill Profile",
    badge: "New in v1.0",
    accent: "#4f46e5",
    iconName: "templates",
    summary:
      "Launch pre-built office templates in 1 click, save any of your own documents as reusable templates, and store your office info locally to fill PDF forms in 2 seconds.",
    flowSteps: [
      "Open Templates & Auto-Fill",
      "Save your Office Profile once",
      "Click a Template or Auto-Fill PDF Form",
    ],
    bullets: [
      {
        label: "5 Ready-to-Use Templates",
        detail: "Fax Cover Sheet (.docx), Auto-Calculating Invoice (.xlsx), Printable Office Checklist (.pdf), Company Memo (.docx), and Expense & Mileage Log (.xlsx).",
      },
      {
        label: "Save Your Own Templates",
        detail: "Save any open PDF, Word, Excel, or Note document into 'My Saved Templates' to reuse anytime.",
      },
      {
        label: "1-Click PDF Form Auto-Fill & Quick Info Chips",
        detail: "Click Auto-Fill on fillable PDFs to populate Name, Company, Address, Phone, Email & Date automatically — or drop profile text boxes onto flat PDFs.",
      },
    ],
    tip: "Your Auto-Fill Profile stays 100% locally on your PC — never uploaded anywhere.",
  },
  {
    id: "word-editor",
    category: "office",
    title: "Word (.docx) Rich Editor, Form Builder & Auto-Complete Forms",
    badge: "Updated in v1.4",
    accent: "#2563eb",
    iconName: "word",
    summary:
      "Edit .docx files with headings, fonts, line spacing, tables, images (Ctrl+V), Find & Replace, and build fillable office forms in seconds.",
    bullets: [
      {
        label: "Easy Word Form Builder (Forms menu)",
        detail: "Insert labeled fields, 2-column form grids, clickable ☐ checkboxes, Yes/No choices, Date lines, Signature blocks, section banners, and callouts.",
      },
      {
        label: "6 Built-In Auto-Complete Word Forms",
        detail: "Client Intake, PTO Request, Purchase Order, Incident Report, Work Order, and Mutual NDA — ready in 1 click from Word's Forms menu or Templates.",
      },
      {
        label: "One-Click Auto-Fill & Interactive ☐",
        detail: "Click Auto-Fill in the Word toolbar to populate your saved Office Profile details, and click any ☐ checkbox to toggle ☑ right inside the doc.",
      },
    ],
  },
  {
    id: "excel-editor",
    category: "office",
    title: "Excel (.xlsx / .csv) Spreadsheet Editor",
    accent: "#16a34a",
    iconName: "excel",
    summary:
      "Full formula engine (SUM, AVERAGE, IF, SUMIF, COUNTIF, ROUND...), live selection Count/Sum/Avg stats, copy/paste directly with Microsoft Excel, freeze header row, resizable columns, and 1-click PDF export.",
  },
  {
    id: "pptx-viewer",
    category: "office",
    title: "PowerPoint (.pptx) Viewer & Presenter",
    accent: "#ea580c",
    iconName: "pptx",
    summary:
      "View slide decks with thumbnail sidebar (Ctrl+B), launch Full-Screen Presenter Mode (F5) with live timer, Blackout (B), Speaker Notes (N), and convert cleanly to vector PDF.",
  },
  {
    id: "tiff-fax-editor",
    category: "office",
    title: "Multi-Page TIFF / Fax & Image Studio",
    accent: "#0891b2",
    iconName: "tiff",
    summary:
      "Open multi-page CCITT G3/G4 faxes and PNG/JPG/WebP images. Fix stretched fax aspect ratios, despeckle noise, deskew, clean B&W, annotate, and convert to PDF.",
  },
  {
    id: "outlook-office-variants",
    category: "office",
    title: "Outlook Emails (.eml, .msg), Invites (.ics), Contacts (.vcf) & Legacy .xls",
    badge: "Updated in v1.7",
    accent: "#0284c7",
    iconName: "notes",
    summary:
      "Open native Outlook .msg files, .eml messages, calendar invites, contact cards, legacy .xls spreadsheets, templates, and macro-enabled Office files without installing Microsoft Office or Outlook.",
    bullets: [
      {
        label: "Outlook Viewer (.eml, .msg, .ics, .vcf)",
        detail: "Reads formatted HTML, plain-text, or compressed-RTF emails with attachments (open attached PDFs/Word/Excel straight in SnappyPDF or save them), .ics calendar invites, and .vcf contact cards.",
      },
      {
        label: "More Word, Excel & PowerPoint Formats",
        detail: "Now opens .dotx/.docm/.dotm (Word), .xls/.xlsm/.xlsb/.xltx/.xltm (Excel), and .ppsx/.potx/.pptm/.ppsm (PowerPoint) safely — without running macros or overwriting original templates.",
      },
      {
        label: "Convert & Combine Anywhere",
        detail: "Works in Drag-and-Drop Merge, Batch Convert, and Windows Explorer Right-Click → Convert / Combine to PDF.",
      },
    ],
  },
  {
    id: "notes-markdown",
    category: "office",
    title: "Notes, Markdown, RTF & JSON Editor",
    accent: "#64748b",
    iconName: "notes",
    summary:
      "Replaces Notepad & WordPad in the same tabs — open .txt, .md, .rtf, .json, and .log files with live Markdown split preview, JSON formatter, and PDF export.",
  },

  // ── WORKSPACE, THEMES & UPDATES ──
  {
    id: "split-zen-command",
    category: "workspace",
    title: "Split View, Command Bar & Zen Mode",
    accent: "#e11d48",
    iconName: "split",
    summary:
      "Work faster across multiple documents without cluttering your desktop.",
    bullets: [
      {
        label: "Side-by-Side Split View",
        detail: "Click Split on the top bar to view a PDF invoice on the left while editing Excel, Word, or Notes on the right.",
      },
      {
        label: "Quick Command Bar",
        detail: "Press Ctrl+K to jump to any tab, recent file, tool, or color palette in two keystrokes.",
        shortcut: "Ctrl+K",
      },
      {
        label: "Zen Focus Mode",
        detail: "Press Ctrl+\\ to hide the top bars for distraction-free reading or reviewing.",
        shortcut: "Ctrl+\\",
      },
    ],
  },
  {
    id: "scan-cleanup-smart-split",
    category: "scan",
    title: "Blank-Page Auto-Remover & Smart PDF Split",
    badge: "New in v1.6",
    accent: "#7c3aed",
    iconName: "scan",
    summary:
      "Automatically detect and skip blank duplex scanner pages during scanning or remove them later from any PDF, and split big scan stacks by blank separator sheets or Bookmarks.",
    bullets: [
      { label: "Skip Blank Pages in Scan", detail: "Auto-skips empty backs of double-sided pages, or click Remove Blanks in the scan tray." },
      { label: "Tools → Split PDF", detail: "Split by Custom Ranges, Every N Pages, Blank Separators, or top-level Bookmarks." },
    ],
  },
  {
    id: "booklet-print-queue",
    category: "print",
    title: "Booklet Printing & Multi-File Print Queue",
    badge: "New in v1.6",
    accent: "#059669",
    iconName: "printer",
    summary:
      "Print folded saddle-stitch booklets from Smart Print Studio, or queue mixed PDF, Word, Excel, PowerPoint, Outlook & Image files to print together without saving a merged file first.",
    bullets: [
      { label: "Booklet Mode", detail: "Automatically reorders pages into folded front/back spreads (print double-sided, Flip on Short Edge)." },
      { label: "Multi-File Print Queue", detail: "Open from Home or Ctrl+K, add files or import all open tabs, reorder, and Print All or Save as PDF Packet." },
    ],
  },
  {
    id: "excel-power-upgrades",
    category: "office",
    title: "Excel Lookups, Conditional Formatting & Charts",
    badge: "New in v1.6",
    accent: "#16a34a",
    iconName: "excel",
    summary:
      "Now supports VLOOKUP, XLOOKUP, INDEX, MATCH, IFERROR, SUMIFS, COUNTIFS, DAYS, EDATE, ROUNDUP, ROUNDDOWN, one-click Conditional Formatting rules, and live Bar / Line / Pie charts that export cleanly to PDF.",
  },
  {
    id: "pptx-deck-builder",
    category: "office",
    title: "Editable PowerPoint Deck Builder (.pptx)",
    badge: "New in v1.6",
    accent: "#ea580c",
    iconName: "pptx",
    summary:
      "Create new presentations from Home or click Edit on any slide deck to add/duplicate/reorder/delete slides, edit text boxes, bullets, font styles, images, backgrounds & speaker notes, and save directly to .pptx.",
  },
  {
    id: "mail-merge-studio",
    category: "office",
    title: "Mail Merge Studio (Excel/CSV → Personalized PDFs & Word)",
    badge: "New in v1.5",
    accent: "#0284c7",
    iconName: "templates",
    summary:
      "Connect any Excel workbook or CSV list to a Word document with {{Placeholders}} to generate print-ready combined PDF packets or individual named PDF / Word files in one click.",
    flowSteps: [
      "Open Word (or pick a Starter Template)",
      "Load Excel/CSV or Try Sample",
      "Preview every recipient record",
      "Export combined PDF or folder of files",
    ],
    bullets: [
      {
        label: "Live Excel Formulas Included",
        detail: "Merged values use evaluated formula results and currency/percent formatting directly from your sheets.",
      },
      {
        label: "Safe File Names & HTML Escaping",
        detail: "Custom filename patterns like Invoice_{{Name}}_{{RowNumber}} are cleaned automatically for Windows.",
      },
    ],
  },
  {
    id: "word-hf-snippets",
    category: "office",
    title: "Word Headers, Footers & Reusable Snippets Vault",
    badge: "New in v1.5",
    accent: "#7c3aed",
    iconName: "word",
    summary:
      "Add real Headers, Footers & dynamic Page Numbers to Word documents (saved into both .docx and PDF), and store reusable clauses, disclaimers, billing terms, and signatures in your offline Snippets Vault.",
    bullets: [
      {
        label: "Header & Footer Bar in Word",
        detail: "Fill Left/Center/Right slots, pick Page 1 of N position/format, optionally skip Page 1, or click Use My Profile.",
      },
      {
        label: "Clauses & Snippets Vault (Word & PDF)",
        detail: "Search 8 built-in office clauses or save your own. Tokens like {{Company}} and {{Today}} auto-fill from your Office Profile.",
      },
    ],
  },
  {
    id: "folder-wide-search",
    category: "workspace",
    title: "Folder-Wide Document Search (Filing Cabinet)",
    badge: "New in v1.7",
    accent: "#0891b2",
    iconName: "folder",
    summary:
      "Press Ctrl+Shift+F or click Search Folder on Home to search across an entire folder (and subfolders) of PDFs, Word docs, Excel sheets, PowerPoint decks, Outlook .eml/.msg emails, and Notes — 100% offline.",
    bullets: [
      { label: "Click-to-Open & Jump", detail: "Clicking any match opens the file straight to the exact PDF page, Excel sheet, or PowerPoint slide." },
      { label: "Filter by File Type", detail: "Narrow hits to PDF, Word, Excel, PPTX, Outlook, or Text, with live streaming results and Stop control." },
    ],
  },
  {
    id: "office-pack-sync",
    category: "workspace",
    title: "1-Click Office Pack Export / Import (.snappypack)",
    badge: "New in v1.7",
    accent: "#6366f1",
    iconName: "templates",
    summary:
      "Open Appearance Studio → Team & Multi-PC Office Pack to export your custom stamps, logos, snippets vault, saved templates, theme, default PDF zoom & office profile as one .snappypack file — and import (Merge or Replace) on any other office PC in seconds.",
  },
  {
    id: "appearance-studio",
    category: "workspace",
    title: "Appearance & Palette Studio",
    accent: "#8b5cf6",
    iconName: "palette",
    summary:
      "Click the Palette icon on the top bar to personalize SnappyPDF with 4 workspace styles (Atelier Paper, Obsidian Precision, Nordic Studio, Swiss Minimal), 8 Light/Dark palettes, custom accent colors, desk backdrops, Default PDF Zoom (Fit Page Width, Fit Page, 100%, 115%), and Windows Explorer right-click toggle.",
  },
  {
    id: "updates-recovery",
    category: "workspace",
    title: "Automatic Draft Recovery & One-Click Updates",
    accent: "#059669",
    iconName: "refresh",
    summary:
      "SnappyPDF protects unsaved changes on close, automatically remembers your open tabs & drafts across restarts and upgrades, and notifies you when a new GitHub release is ready.",
  },
];

export const HELP_SHORTCUT_GROUPS: Array<{
  group: string;
  items: Array<{ keys: string; desc: string }>;
}> = [
  {
    group: "General & Navigation",
    items: [
      { keys: "F1", desc: "Open this Visual Help Guide" },
      { keys: "Ctrl + K", desc: "Open Quick Command Bar" },
      { keys: "Ctrl + O", desc: "Open File(s)" },
      { keys: "Ctrl + S / Ctrl + Shift + S", desc: "Save / Save As" },
      { keys: "Ctrl + P", desc: "Open Smart Print Studio" },
      { keys: "Ctrl + F", desc: "Find / Find & Replace" },
      { keys: "Ctrl + Shift + F", desc: "Search Across Folder (Filing Cabinet)" },
      { keys: "Ctrl + B", desc: "Toggle Pages / Slides Sidebar" },
      { keys: "Ctrl + \\", desc: "Toggle Zen Focus Mode" },
      { keys: "Ctrl + W", desc: "Close Active Tab" },
    ],
  },
  {
    group: "PDF Editing, Stamps & Zoom",
    items: [
      { keys: "Ctrl + Z / Ctrl + Y", desc: "Undo / Redo (including batch merges)" },
      { keys: "T / E / R", desc: "Add Text / Edit Text / Redact" },
      { keys: "N", desc: "Drop Collapsible Sticky Note Comment" },
      { keys: "P / M / X", desc: "Pen / Highlighter / Swipe-Eraser" },
      { keys: "V / H", desc: "Select Tool / Hand Pan Tool" },
      { keys: "Ctrl + D", desc: "Duplicate Selected Text Box or Stamp" },
      { keys: "Arrow / Shift + Arrow", desc: "Fine-Nudge Selected Stamp or Text" },
      { keys: "Hold Alt", desc: "Temporarily Bypass Smart Layout Snap" },
      { keys: "Ctrl + Scroll", desc: "Smooth Zoom In / Out" },
      { keys: "F5", desc: "Start PowerPoint Full-Screen Presentation" },
    ],
  },
];
