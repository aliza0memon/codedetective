/* ============================================================
   CODE DETECTIVE · script.js
   Simplified two-pass semantic analyzer (educational model)
   ============================================================ */

// ---------- 1. Element references (ids must match index.html) ----------
const codeInput   = document.getElementById("codeInput");
const lineNumbers = document.getElementById("lineNumbers");
const analyzeBtn  = document.getElementById("analyzeBtn");
const pass1Output = document.getElementById("pass1Output");
const symbolBody  = document.getElementById("symbolBody");
const pass2Output = document.getElementById("pass2Output");
const finalOutput = document.getElementById("finalOutput");

// ---------- 2. Example programs ----------
const EXAMPLES = {
    forward: `int main() {

    processPayment();

}

int processPayment() {

    return 1;

}`,

    unresolved: `void processPayment(void);
void checkBalance(void);

int main(void) {
    processPayment();
    generateInvoice();
    return 0;
}`,

    header: `// payment.h
void processPayment(void);
void checkBalance(void);

// payment.c
void processPayment(void) {
    // payment processing
}

void checkBalance(void) {
    // balance checking
}

// main.c
int main(void) {
    processPayment();
    checkBalance();
    return 0;
}`,

    java: `interface Payment {
    void pay();
}

class CreditCard implements Payment {
    public void pay() {
        System.out.println("Payment successful");
    }
}`
};

// ---------- 3. Patterns ----------
const TYPE_WORDS = "void|int|char|float|double|long|short|bool|boolean|String|byte";
const MODIFIERS  = "(?:(?:public|private|protected|static|final)\\s+)*";

// [modifiers] type name ( params ) followed by ; (prototype) or { (definition)
const FUNC_DECL  = new RegExp(`^${MODIFIERS}(?:${TYPE_WORDS})\\s+([A-Za-z_]\\w*)\\s*\\(([^)]*)\\)\\s*([;{])`);

// Starts like a declaration (used to skip declaration lines in Pass 2)
const DECL_START = new RegExp(`^${MODIFIERS}(?:${TYPE_WORDS})\\s+[A-Za-z_]\\w*\\s*\\(`);

const IFACE_HEAD = /^(?:public\s+)?interface\s+([A-Za-z_]\w*)/;
const CLASS_HEAD = /^(?:public\s+)?class\s+([A-Za-z_]\w*)(?:\s+implements\s+([A-Za-z_]\w*))?/;

// Words that look like calls (name followed by "(") but are not function calls
const KEYWORDS = new Set(["if", "while", "for", "switch", "return", "sizeof", "catch", "new", "else", "do", "case", "throw"]);

// Common C library functions: shown as info, not checked
const LIBRARY = new Set(["printf", "scanf", "puts", "malloc", "free", "strlen", "strcpy", "exit"]);

// ---------- 4. Helpers ----------
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Create an element safely (textContent avoids HTML injection)
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function placeholder(text) {
    return el("p", "empty", text);
}

function emptyRow(text) {
    const tr = document.createElement("tr");
    const td = el("td", "empty", text);
    td.colSpan = 5;
    tr.appendChild(td);
    return tr;
}

// Remove /* */ and // comments, then trim spaces
function cleanLine(raw) {
    let text = raw.replace(/\/\*.*?\*\//g, "");
    const idx = text.indexOf("//");
    if (idx >= 0) text = text.slice(0, idx);
    return text.trim();
}

function countChar(text, ch) {
    return [...text].filter(c => c === ch).length;
}

// ---------- 5. Line numbers ----------
function updateLineNumbers() {
    const count = codeInput.value.split("\n").length;
    const numbers = [];
    for (let i = 1; i <= count; i++) numbers.push(i);
    lineNumbers.textContent = numbers.join("\n");
}

codeInput.addEventListener("input", updateLineNumbers);

codeInput.addEventListener("scroll", () => {
    lineNumbers.scrollTop = codeInput.scrollTop;
});

// ---------- 6. Symbol Table helper ----------
// A prototype followed by a definition becomes ONE entry (upgraded to Defined).
function declare(state, name, kind, line, owner, isDefinition) {
    const existing = state.symbols.find(
        s => s.name === name && s.kind === kind && s.owner === owner
    );

    if (!existing) {
        state.symbols.push({
            name,
            kind,
            line,
            owner,
            status: isDefinition ? "Defined" : "Declared"
        });
        return;
    }

    if (isDefinition && existing.status === "Defined") {
        state.errors.push(
            `Line ${line}: ${name}() is defined more than once (first at line ${existing.line}).`
        );
        return;
    }

    if (isDefinition) {
        existing.status = "Defined";   // keep the first line number
    }
}

// ---------- 7. PASS 1: Declaration collection ----------
function pass1(lines) {
    const state = { symbols: [], errors: [], implementsList: [] };
    const declLines = new Set();
    const ownerStack = [];   // which interface/class block we are inside
    let depth = 0;           // how many { are currently open

    lines.forEach((raw, index) => {
        const lineNo = index + 1;
        const code = cleanLine(raw);
        if (!code || code.startsWith("#")) return;   // skip blank, comment, #include

        const owner   = ownerStack[ownerStack.length - 1] || null;
        const atLevel = depth === (owner ? owner.level : 0);   // directly inside a block

        const opens  = countChar(code, "{");
        const closes = countChar(code, "}");

        const ifaceMatch = code.match(IFACE_HEAD);
        const classMatch = code.match(CLASS_HEAD);
        const declMatch  = atLevel ? code.match(FUNC_DECL) : null;

        if (atLevel && ifaceMatch) {
            const name = ifaceMatch[1];
            declare(state, name, "Interface", lineNo, null, false);
            declLines.add(lineNo);
            if (opens > 0) ownerStack.push({ name, kind: "Interface", level: depth + 1 });

        } else if (atLevel && classMatch) {
            const name  = classMatch[1];
            const iface = classMatch[2] || null;
            declare(state, name, "Class", lineNo, null, true);
            declLines.add(lineNo);
            if (iface) state.implementsList.push({ cls: name, iface, line: lineNo });
            if (opens > 0) ownerStack.push({ name, kind: "Class", level: depth + 1 });

        } else if (declMatch) {
            const name = declMatch[1];
            const isDefinition = declMatch[3] === "{";
            declLines.add(lineNo);

            if (owner && owner.kind === "Interface") {
                declare(state, name, "Method", lineNo, owner.name, false);   // contract: always Declared
            } else if (owner && owner.kind === "Class") {
                declare(state, name, "Method", lineNo, owner.name, isDefinition);
            } else {
                declare(state, name, "Function", lineNo, null, isDefinition);
            }
        }

        // Update brace depth, then close any block we have left
        depth += opens - closes;
        while (ownerStack.length && depth < ownerStack[ownerStack.length - 1].level) {
            ownerStack.pop();
        }
    });

    return { ...state, declLines };
}

// ---------- 8. PASS 2: Reference resolution ----------
function pass2(lines, analysis) {
    const { symbols, declLines, implementsList, errors } = analysis;
    const rows = [];

    // 8a. Check every call (reference)
    lines.forEach((raw, index) => {
        const lineNo = index + 1;
        const code = cleanLine(raw);
        if (!code || code.startsWith("#")) return;
        if (declLines.has(lineNo) || DECL_START.test(code)) return;   // declarations are not references

        const callRe = /([A-Za-z_]\w*)\s*\(/g;
        let match;
        while ((match = callRe.exec(code)) !== null) {
            const name   = match[1];
            const before = code.slice(0, match.index).trimEnd();

            if (before.endsWith(".") || /\bnew$/.test(before) || KEYWORDS.has(name)) continue;

            if (LIBRARY.has(name)) {
                rows.push({
                    status: "info",
                    name: `${name}()`,
                    target: "Library",
                    result: "ℹ NOT CHECKED",
                    note: `Line ${lineNo} · C library function, outside this analyzer's scope`
                });
                continue;
            }

            const targets = symbols.filter(
                s => s.name === name && (s.kind === "Function" || s.kind === "Method")
            );

            if (targets.length > 0) {
                const target  = targets[0];
                const forward = target.line > lineNo;   // declared AFTER the use
                rows.push({
                    status: "resolved",
                    name: `${name}()`,
                    target: "Symbol Table",
                    result: forward ? "✓ FORWARD REFERENCE RESOLVED" : "✓ RESOLVED",
                    note: `Line ${lineNo} → matched declaration at line ${target.line} (${target.status})`
                });
            } else {
                errors.push(`Line ${lineNo}: ${name}() is used but never declared.`);
                rows.push({
                    status: "unresolved",
                    name: `${name}()`,
                    target: "Symbol Table",
                    result: "✗ UNRESOLVED REFERENCE",
                    note: `Line ${lineNo} · Reason: declaration not found`
                });
            }
        }
    });

    // 8b. Check each "implements" class against its interface contract
    implementsList.forEach(({ cls, iface, line }) => {
        const ifaceSym = symbols.find(s => s.kind === "Interface" && s.name === iface);

        if (!ifaceSym) {
            errors.push(`Line ${line}: ${cls} implements ${iface}, but interface ${iface} was not found.`);
            rows.push({
                status: "unresolved",
                name: `${cls} implements ${iface}`,
                target: "Symbol Table",
                result: "✗ INTERFACE NOT FOUND",
                note: `Line ${line} · Reason: interface declaration not found`
            });
            return;
        }

        const required = symbols.filter(s => s.kind === "Method" && s.owner === iface);

        required.forEach(req => {
            const impl = symbols.find(
                s => s.kind === "Method" && s.owner === cls && s.name === req.name && s.status === "Defined"
            );

            if (impl) {
                rows.push({
                    status: "resolved",
                    name: `${req.name}()`,
                    target: `${cls} implements ${iface}`,
                    result: "✓ IMPLEMENTED",
                    note: `Contract at line ${req.line} → implementation at line ${impl.line}`
                });
            } else {
                errors.push(`Line ${line}: ${cls} must implement ${req.name}() from ${iface}.`);
                rows.push({
                    status: "unresolved",
                    name: `${req.name}()`,
                    target: `${cls} implements ${iface}`,
                    result: "✗ MISSING METHOD",
                    note: `${cls} does not provide ${req.name}()`
                });
            }
        });
    });

    return rows;
}

// ---------- 9. Rendering ----------
function makeDeclCard(sym) {
    const card = el("div", "decl-card");
    card.appendChild(el("span", "tick", "✓"));

    const label = (sym.kind === "Function" || sym.kind === "Method") ? `${sym.name}()` : sym.name;
    card.appendChild(document.createTextNode(label));

    const owner = sym.owner ? ` · in ${sym.owner}` : "";
    card.appendChild(el("span", "kind", `${sym.kind} · line ${sym.line}${owner}`));
    return card;
}

function renderSymbolTable(symbols) {
    symbolBody.replaceChildren();

    if (symbols.length === 0) {
        symbolBody.appendChild(emptyRow("No symbols found."));
        return;
    }

    symbols.forEach(sym => {
        const tr = document.createElement("tr");
        tr.appendChild(el("td", "", sym.name));
        tr.appendChild(el("td", "", sym.kind));
        tr.appendChild(el("td", "", String(sym.line)));

        const statusTd = document.createElement("td");
        const badge = el("span", sym.status === "Defined" ? "badge badge-defined" : "badge badge-declared", sym.status);
        statusTd.appendChild(badge);
        tr.appendChild(statusTd);

        tr.appendChild(el("td", "", sym.owner || "—"));
        symbolBody.appendChild(tr);
    });
}

function makeFlowRow(row) {
    const wrap = el("div", `flow-row ${row.status}`);
    wrap.appendChild(el("span", "flow-name", row.name));
    wrap.appendChild(el("span", "flow-arrow", "→"));
    wrap.appendChild(el("span", "flow-target", row.target));
    wrap.appendChild(el("span", "flow-arrow", "→"));
    wrap.appendChild(el("span", "flow-result", row.result));
    wrap.appendChild(el("div", "flow-note", row.note));
    return wrap;
}

function renderFinal(errors) {
    finalOutput.replaceChildren();
    const banner = el("div", "final-banner " + (errors.length ? "final-error" : "final-success"));

    if (errors.length === 0) {
        banner.appendChild(el("h3", "", "✓ ANALYSIS SUCCESSFUL"));
        banner.appendChild(el("p", "", "All references resolved. No semantic errors found."));
    } else {
        banner.appendChild(el("h3", "", "✗ SEMANTIC ERROR"));
        banner.appendChild(el("p", "", `${errors.length} problem(s) found:`));
        const list = el("ul");
        errors.forEach(msg => list.appendChild(el("li", "", msg)));
        banner.appendChild(list);
    }

    finalOutput.appendChild(banner);
}

function resetPanels() {
    pass1Output.replaceChildren(placeholder("Click Analyze Code to start."));
    symbolBody.replaceChildren(emptyRow("Empty. Run Pass 1 to fill it."));
    pass2Output.replaceChildren(placeholder("Waiting for Pass 1 to finish."));
    finalOutput.replaceChildren(placeholder("No analysis yet."));
}

// ---------- 10. Main run (animated so each step is visible) ----------
let runCounter = 0;

async function runAnalysis() {
    const run = ++runCounter;
    const isStale = () => run !== runCounter;   // a newer click has started

    if (codeInput.value.trim() === "") {
        finalOutput.replaceChildren(placeholder("Nothing to analyze. Type some code first."));
        return;
    }

    const lines = codeInput.value.split("\n");

    pass1Output.replaceChildren(placeholder("Scanning lines..."));
    symbolBody.replaceChildren(emptyRow("Filling..."));
    pass2Output.replaceChildren(placeholder("Waiting for Pass 1 to finish."));
    finalOutput.replaceChildren(placeholder("Analysis in progress..."));

    // Compute both passes
    const analysis = pass1(lines);
    const rows = pass2(lines, analysis);

    // ----- Reveal PASS 1 -----
    pass1Output.replaceChildren();
    if (analysis.symbols.length === 0) {
        pass1Output.appendChild(placeholder("No declarations found."));
    }
    for (const sym of analysis.symbols) {
        if (isStale()) return;
        pass1Output.appendChild(makeDeclCard(sym));
        await sleep(150);
    }

    await sleep(200);
    if (isStale()) return;
    renderSymbolTable(analysis.symbols);

    // ----- Reveal PASS 2 -----
    await sleep(300);
    if (isStale()) return;
    pass2Output.replaceChildren();
    if (rows.length === 0) {
        pass2Output.appendChild(placeholder("No function calls found."));
    }
    for (const row of rows) {
        if (isStale()) return;
        pass2Output.appendChild(makeFlowRow(row));
        await sleep(250);
    }

    // ----- Final verdict -----
    await sleep(200);
    if (isStale()) return;
    renderFinal(analysis.errors);
}

// ---------- 11. Wire up buttons ----------
analyzeBtn.addEventListener("click", runAnalysis);

document.querySelectorAll("[data-example]").forEach(btn => {
    btn.addEventListener("click", () => {
        codeInput.value = EXAMPLES[btn.dataset.example] || "";
        updateLineNumbers();
        resetPanels();
    });
});

// Start with line numbers visible
updateLineNumbers();
