import { OfficeAutoFillProfile, formatFullAddress, formatTodayLong } from "./templatesAndAutofill";

export type WordFormBlockId =
  | "text-field"
  | "form-grid-2col"
  | "checkbox"
  | "yes-no"
  | "date-line"
  | "signature-block"
  | "section-banner"
  | "callout-box";

export interface WordFormBlockMeta {
  id: WordFormBlockId;
  label: string;
  description: string;
  html: string;
}

export const WORD_FORM_BLOCKS: WordFormBlockMeta[] = [
  {
    id: "text-field",
    label: "Labeled Text Field",
    description: "Clean fillable line with label",
    html: `<p><strong>Field Name:</strong> <span class="wf-field" data-wf-field="custom">Enter text here...</span></p>`,
  },
  {
    id: "form-grid-2col",
    label: "2-Column Form Table",
    description: "Structured Name / Company / Phone / Email rows",
    html: `<table><thead><tr><th>Field</th><th>Information</th></tr></thead><tbody><tr><td><strong>Full Name</strong></td><td><span class="wf-field" data-wf-field="fullName">[Full Name]</span></td></tr><tr><td><strong>Company</strong></td><td><span class="wf-field" data-wf-field="company">[Company]</span></td></tr><tr><td><strong>Phone</strong></td><td><span class="wf-field" data-wf-field="phone">[Phone]</span></td></tr><tr><td><strong>Email</strong></td><td><span class="wf-field" data-wf-field="email">[Email]</span></td></tr></tbody></table><p><br/></p>`,
  },
  {
    id: "checkbox",
    label: "Interactive Checkbox (☐)",
    description: "Click anytime to toggle ☐ / ☑",
    html: `<p><span class="wf-check">☐</span> Checklist or agreement item</p>`,
  },
  {
    id: "yes-no",
    label: "Yes / No Selection",
    description: "Two clickable checkboxes on one line",
    html: `<p><strong>Question / Approval:</strong> &nbsp; <span class="wf-check">☐</span> Yes &nbsp;&nbsp; <span class="wf-check">☐</span> No &nbsp;&nbsp; <span class="wf-check">☐</span> N/A</p>`,
  },
  {
    id: "date-line",
    label: "Today's Date Field",
    description: "Auto-filled with current date",
    html: `<p><strong>Date:</strong> <span class="wf-field" data-wf-field="date">${formatTodayLong()}</span></p>`,
  },
  {
    id: "signature-block",
    label: "Signature & Date Block",
    description: "Ready for printing or signing",
    html: `<table><tbody><tr><td><strong>Signature:</strong><br/><br/>______________________________</td><td><strong>Date:</strong><br/><br/><span class="wf-field" data-wf-field="date">${formatTodayLong()}</span></td></tr><tr><td><strong>Printed Name:</strong> <span class="wf-field" data-wf-field="fullName">[Full Name]</span></td><td><strong>Title:</strong> <span class="wf-field" data-wf-field="jobTitle">[Job Title]</span></td></tr></tbody></table><p><br/></p>`,
  },
  {
    id: "section-banner",
    label: "Section Header Banner",
    description: "Shaded heading bar to organize forms",
    html: `<p class="wf-banner"><strong>SECTION TITLE</strong></p><p><br/></p>`,
  },
  {
    id: "callout-box",
    label: "Instructions / Callout Box",
    description: "Highlighted instruction note",
    html: `<blockquote class="wf-callout"><strong>Instructions:</strong> Please complete all required fields below and click <strong>Auto-Fill</strong> to populate your saved office profile details automatically.</blockquote><p><br/></p>`,
  },
];

export type AutoCompleteWordFormId =
  | "client-intake"
  | "pto-request"
  | "purchase-order"
  | "incident-report"
  | "work-order"
  | "nda-agreement";

export interface AutoCompleteWordFormMeta {
  id: AutoCompleteWordFormId;
  title: string;
  fileName: string;
  subtitle: string;
}

export const AUTOCOMPLETE_WORD_FORMS: AutoCompleteWordFormMeta[] = [
  {
    id: "client-intake",
    title: "Client Intake & Contact Form",
    fileName: "Client_Intake_Form.docx",
    subtitle: "Contact info, service checkboxes, notes & signature block",
  },
  {
    id: "pto-request",
    title: "Employee Time-Off (PTO) Request",
    fileName: "PTO_Request_Form.docx",
    subtitle: "Leave type checkboxes, dates, manager approval & sign-off",
  },
  {
    id: "purchase-order",
    title: "Purchase Order / Requisition",
    fileName: "Purchase_Order_Form.docx",
    subtitle: "Vendor block, itemized table, delivery & approval signature",
  },
  {
    id: "incident-report",
    title: "Incident / Service Report",
    fileName: "Incident_Report_Form.docx",
    subtitle: "Date, location, severity checkboxes, details & follow-up",
  },
  {
    id: "work-order",
    title: "Work Order & Job Sign-Off",
    fileName: "Work_Order_Form.docx",
    subtitle: "Customer details, scope table, completion checks & signature",
  },
  {
    id: "nda-agreement",
    title: "Mutual NDA / Confidentiality Form",
    fileName: "Mutual_NDA_Form.docx",
    subtitle: "Clean office NDA template with auto-filled company & dual sign-off",
  },
];

function esc(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function fieldSpan(key: string, value: string, fallbackToken: string): string {
  const clean = value.trim();
  return `<span class="wf-field" data-wf-field="${key}">${esc(clean || fallbackToken)}</span>`;
}

export function buildAutoCompleteWordFormHtml(
  id: AutoCompleteWordFormId,
  profile: OfficeAutoFillProfile
): string {
  const date = formatTodayLong();
  const fullAddr = formatFullAddress(profile);

  const headerCompany = esc(profile.company.trim() || "COMPANY / OFFICE NAME");
  const headerSub = esc(
    [fullAddr, profile.phone, profile.email].filter(Boolean).join("  •  ") ||
      "Address  •  Phone  •  Email"
  );

  if (id === "client-intake") {
    return `
      <h1>CLIENT INTAKE &amp; CONTACT FORM</h1>
      <p><strong>${headerCompany}</strong> &nbsp;|&nbsp; ${headerSub}</p>
      <p class="wf-banner"><strong>1. CLIENT INFORMATION</strong></p>
      <table><tbody>
        <tr><th>Full Name</th><td>${fieldSpan("fullName", profile.fullName, "[Full Name]")}</td><th>Date</th><td>${fieldSpan("date", date, "[Date]")}</td></tr>
        <tr><th>Company</th><td>${fieldSpan("company", profile.company, "[Company]")}</td><th>Title</th><td>${fieldSpan("jobTitle", profile.jobTitle, "[Job Title]")}</td></tr>
        <tr><th>Phone</th><td>${fieldSpan("phone", profile.phone, "[Phone]")}</td><th>Email</th><td>${fieldSpan("email", profile.email, "[Email]")}</td></tr>
        <tr><th>Address</th><td colspan="3">${fieldSpan("address", fullAddr, "[Address]")}</td></tr>
      </tbody></table>
      <p class="wf-banner"><strong>2. SERVICE REQUESTED</strong></p>
      <p><span class="wf-check">☐</span> New Account Setup &nbsp;&nbsp; <span class="wf-check">☐</span> Consultation &nbsp;&nbsp; <span class="wf-check">☐</span> Billing / Invoice &nbsp;&nbsp; <span class="wf-check">☐</span> Document Review &nbsp;&nbsp; <span class="wf-check">☐</span> Other</p>
      <p><strong>Preferred Contact Method:</strong> &nbsp; <span class="wf-check">☐</span> Phone &nbsp;&nbsp; <span class="wf-check">☐</span> Email &nbsp;&nbsp; <span class="wf-check">☐</span> Fax (${fieldSpan("fax", profile.fax, "[Fax]")})</p>
      <h3>Notes / Additional Details</h3>
      <p>Describe your request or any relevant deadlines here...</p>
      <p class="wf-banner"><strong>3. ACKNOWLEDGMENT &amp; SIGNATURE</strong></p>
      <table><tbody>
        <tr><td><strong>Signature:</strong><br/><br/>______________________________</td><td><strong>Date:</strong><br/><br/>${fieldSpan("date", date, "[Date]")}</td></tr>
      </tbody></table>
    `;
  }

  if (id === "pto-request") {
    return `
      <h1>EMPLOYEE TIME-OFF (PTO) REQUEST</h1>
      <p><strong>${headerCompany}</strong></p>
      <table><tbody>
        <tr><th>Employee Name</th><td>${fieldSpan("fullName", profile.fullName, "[Full Name]")}</td><th>Date Submitted</th><td>${fieldSpan("date", date, "[Date]")}</td></tr>
        <tr><th>Role / Title</th><td>${fieldSpan("jobTitle", profile.jobTitle, "[Job Title]")}</td><th>Phone</th><td>${fieldSpan("phone", profile.phone, "[Phone]")}</td></tr>
        <tr><th>Email</th><td colspan="3">${fieldSpan("email", profile.email, "[Email]")}</td></tr>
      </tbody></table>
      <p class="wf-banner"><strong>REQUESTED LEAVE DETAILS</strong></p>
      <p><strong>Leave Type:</strong> &nbsp; <span class="wf-check">☐</span> Vacation / PTO &nbsp;&nbsp; <span class="wf-check">☐</span> Sick Leave &nbsp;&nbsp; <span class="wf-check">☐</span> Personal &nbsp;&nbsp; <span class="wf-check">☐</span> Unpaid &nbsp;&nbsp; <span class="wf-check">☐</span> Bereavement</p>
      <table><tbody>
        <tr><th>Start Date</th><td>[MM/DD/YYYY]</td><th>End Date</th><td>[MM/DD/YYYY]</td></tr>
        <tr><th>Total Hours / Days</th><td>[Hours / Days]</td><th>Coverage Contact</th><td>[Colleague Name]</td></tr>
      </tbody></table>
      <p><strong>Notes / Comments:</strong> Optional details for manager review.</p>
      <p class="wf-banner"><strong>APPROVAL</strong></p>
      <p><span class="wf-check">☐</span> Approved &nbsp;&nbsp; <span class="wf-check">☐</span> Approved with Changes &nbsp;&nbsp; <span class="wf-check">☐</span> Denied</p>
      <table><tbody>
        <tr><td><strong>Employee Signature:</strong><br/><br/>______________________________</td><td><strong>Manager Signature:</strong><br/><br/>______________________________</td></tr>
      </tbody></table>
    `;
  }

  if (id === "purchase-order") {
    return `
      <h1>PURCHASE ORDER / REQUISITION</h1>
      <p><strong>${headerCompany}</strong> &nbsp;|&nbsp; ${headerSub}</p>
      <table><tbody>
        <tr><th>PO Number</th><td>PO-${new Date().getFullYear()}-001</td><th>Order Date</th><td>${fieldSpan("date", date, "[Date]")}</td></tr>
        <tr><th>Requested By</th><td>${fieldSpan("fullName", profile.fullName, "[Full Name]")}</td><th>Email</th><td>${fieldSpan("email", profile.email, "[Email]")}</td></tr>
        <tr><th>Vendor Name</th><td>[Vendor Name]</td><th>Vendor Phone</th><td>[Vendor Phone]</td></tr>
        <tr><th>Ship To</th><td colspan="3">${fieldSpan("address", fullAddr, "[Address]")}</td></tr>
      </tbody></table>
      <p class="wf-banner"><strong>ORDER ITEMS</strong></p>
      <table><thead><tr><th>Qty</th><th>Item / Part #</th><th>Description</th><th>Unit Price</th><th>Total</th></tr></thead><tbody>
        <tr><td>1</td><td>ITEM-01</td><td>Description here</td><td>\$0.00</td><td>\$0.00</td></tr>
        <tr><td>1</td><td>ITEM-02</td><td>Description here</td><td>\$0.00</td><td>\$0.00</td></tr>
        <tr><td></td><td></td><td><strong>Grand Total</strong></td><td></td><td><strong>\$0.00</strong></td></tr>
      </tbody></table>
      <p><strong>Urgency:</strong> &nbsp; <span class="wf-check">☐</span> Standard &nbsp;&nbsp; <span class="wf-check">☐</span> Rush &nbsp;&nbsp; <span class="wf-check">☐</span> Next-Day</p>
      <table><tbody>
        <tr><td><strong>Authorized Signature:</strong><br/><br/>______________________________</td><td><strong>Date Approved:</strong><br/><br/>${fieldSpan("date", date, "[Date]")}</td></tr>
      </tbody></table>
    `;
  }

  if (id === "incident-report") {
    return `
      <h1>INCIDENT / SERVICE REPORT</h1>
      <p><strong>${headerCompany}</strong> &nbsp;|&nbsp; ${headerSub}</p>
      <table><tbody>
        <tr><th>Reported By</th><td>${fieldSpan("fullName", profile.fullName, "[Full Name]")}</td><th>Date of Report</th><td>${fieldSpan("date", date, "[Date]")}</td></tr>
        <tr><th>Title / Dept</th><td>${fieldSpan("jobTitle", profile.jobTitle, "[Job Title]")}</td><th>Contact Phone</th><td>${fieldSpan("phone", profile.phone, "[Phone]")}</td></tr>
        <tr><th>Location</th><td>[Site / Room]</td><th>Date &amp; Time of Event</th><td>[MM/DD/YYYY HH:MM]</td></tr>
      </tbody></table>
      <p><strong>Severity Level:</strong> &nbsp; <span class="wf-check">☐</span> Low &nbsp;&nbsp; <span class="wf-check">☐</span> Moderate &nbsp;&nbsp; <span class="wf-check">☐</span> High &nbsp;&nbsp; <span class="wf-check">☐</span> Critical</p>
      <p class="wf-banner"><strong>DESCRIPTION &amp; IMMEDIATE ACTION</strong></p>
      <p><strong>What happened?</strong> Provide a factual, step-by-step summary here.</p>
      <p><strong>Immediate action taken:</strong> Describe containment or repair steps taken.</p>
      <p><strong>Follow-up required?</strong> &nbsp; <span class="wf-check">☐</span> Yes &nbsp;&nbsp; <span class="wf-check">☐</span> No &nbsp;&nbsp; (Owner: ____________________)</p>
      <table><tbody>
        <tr><td><strong>Reporter Signature:</strong><br/><br/>______________________________</td><td><strong>Supervisor Signature:</strong><br/><br/>______________________________</td></tr>
      </tbody></table>
    `;
  }

  if (id === "work-order") {
    return `
      <h1>WORK ORDER &amp; JOB SIGN-OFF</h1>
      <p><strong>${headerCompany}</strong> &nbsp;|&nbsp; ${headerSub}</p>
      <table><tbody>
        <tr><th>Work Order #</th><td>WO-${new Date().getFullYear()}-101</td><th>Date</th><td>${fieldSpan("date", date, "[Date]")}</td></tr>
        <tr><th>Assigned Tech / Lead</th><td>${fieldSpan("fullName", profile.fullName, "[Full Name]")}</td><th>Phone</th><td>${fieldSpan("phone", profile.phone, "[Phone]")}</td></tr>
        <tr><th>Customer / Dept</th><td>[Customer Name]</td><th>Service Address</th><td>[Location]</td></tr>
      </tbody></table>
      <p class="wf-banner"><strong>SCOPE OF WORK &amp; CHECKLIST</strong></p>
      <p><span class="wf-check">☐</span> Inspected site / equipment &nbsp;&nbsp; <span class="wf-check">☐</span> Completed requested work &nbsp;&nbsp; <span class="wf-check">☐</span> Tested &amp; verified &nbsp;&nbsp; <span class="wf-check">☐</span> Area cleaned</p>
      <table><thead><tr><th>Task / Part</th><th>Qty / Hrs</th><th>Status</th><th>Notes</th></tr></thead><tbody>
        <tr><td>Service item 1</td><td>1.0</td><td>Complete</td><td></td></tr>
        <tr><td>Service item 2</td><td>1.0</td><td>Pending</td><td></td></tr>
      </tbody></table>
      <table><tbody>
        <tr><td><strong>Customer Sign-Off:</strong><br/><br/>______________________________</td><td><strong>Completed By / Date:</strong><br/><br/>${fieldSpan("date", date, "[Date]")}</td></tr>
      </tbody></table>
    `;
  }

  // nda-agreement
  return `
    <h1>MUTUAL NON-DISCLOSURE AGREEMENT</h1>
    <p>This Mutual Non-Disclosure Agreement (&ldquo;Agreement&rdquo;) is entered into on ${fieldSpan("date", date, "[Date]")} between:</p>
    <p><strong>Party A:</strong> ${fieldSpan("company", profile.company, "[Company]")}, located at ${fieldSpan("address", fullAddr, "[Address]")}, and</p>
    <p><strong>Party B:</strong> <span class="wf-field" data-wf-field="custom">[Counterparty Company / Name]</span>.</p>
    <p class="wf-banner"><strong>KEY TERMS</strong></p>
    <ul>
      <li><strong>Confidential Information:</strong> Both parties agree to protect non-public business, financial, technical, and client information shared in connection with the proposed engagement.</li>
      <li><strong>Permitted Use:</strong> Confidential Information may only be used to evaluate or perform the business relationship between the parties.</li>
      <li><strong>Term:</strong> Obligations remain in effect for <strong>2 years</strong> from the effective date listed above unless otherwise agreed in writing.</li>
      <li><strong>Return / Destruction:</strong> Upon written request, each party shall promptly return or securely destroy the other party&rsquo;s materials.</li>
    </ul>
    <p class="wf-banner"><strong>SIGNATURES</strong></p>
    <table><tbody>
      <tr><td><strong>Party A (${fieldSpan("company", profile.company, "[Company]")}):</strong><br/><br/>______________________________<br/>Name: ${fieldSpan("fullName", profile.fullName, "[Full Name]")}<br/>Title: ${fieldSpan("jobTitle", profile.jobTitle, "[Job Title]")}</td><td><strong>Party B:</strong><br/><br/>______________________________<br/>Name: ________________________<br/>Title: _________________________</td></tr>
    </tbody></table>
  `;
}

/**
 * Populates [data-wf-field] spans and common bracket tokens (e.g. [Full Name], [Company])
 * inside Word HTML using the user's saved Office Auto-Fill Profile.
 */
export function applyProfileToWordHtml(
  html: string,
  profile: OfficeAutoFillProfile
): { html: string; filledCount: number } {
  const fullAddr = formatFullAddress(profile);
  const date = formatTodayLong();

  const fieldMap: Record<string, string> = {
    fullName: profile.fullName.trim(),
    company: profile.company.trim(),
    jobTitle: profile.jobTitle.trim(),
    address: fullAddr,
    phone: profile.phone.trim(),
    fax: profile.fax.trim(),
    email: profile.email.trim(),
    website: profile.website.trim(),
    initials: profile.initials.trim(),
    date,
  };

  let filledCount = 0;

  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html || "<p></p>", "text/html");
    doc.body.querySelectorAll("[data-wf-field]").forEach((el) => {
      const key = el.getAttribute("data-wf-field") || "";
      const replacement = fieldMap[key];
      if (!replacement) return;
      if (el.textContent?.trim() !== replacement) {
        el.textContent = replacement;
        filledCount++;
      }
    });

    // Also replace standalone bracket tokens inside text nodes
    const tokenPairs: Array<[string, string]> = [
      ["[Full Name]", fieldMap.fullName],
      ["[Company]", fieldMap.company],
      ["[Job Title]", fieldMap.jobTitle],
      ["[Address]", fieldMap.address],
      ["[Phone]", fieldMap.phone],
      ["[Fax]", fieldMap.fax],
      ["[Email]", fieldMap.email],
      ["[Website]", fieldMap.website],
      ["[Initials]", fieldMap.initials],
      ["[Date]", fieldMap.date],
    ];

    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    let node: Node | null = walker.nextNode();
    while (node) {
      let text = node.nodeValue || "";
      let changed = false;
      for (const [token, val] of tokenPairs) {
        if (!val || !text.includes(token)) continue;
        text = text.split(token).join(val);
        changed = true;
        filledCount++;
      }
      if (changed) node.nodeValue = text;
      node = walker.nextNode();
    }

    return { html: doc.body.innerHTML, filledCount };
  }

  return { html, filledCount };
}
