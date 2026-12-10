import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// JSX only: exported HTML/PDF templates retain their independent print layout.
const issues = [];
const counts = { files: 0, pageHeaders: 0, tables: 0, buttons: 0, printTables: 0, authHeadings: 0 };
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return ["ui", "__tests__"].includes(entry.name) ? [] : walk(file);
    return file.endsWith(".tsx") && !file.includes(".test.") ? [file] : [];
  });
}
for (const file of [...walk("src/pages"), ...walk("src/components")]) {
  counts.files++;
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const report = (node, message) => issues.push(`${file.replaceAll("\\", "/")}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${message}`);
  const isPrint = node => {
    for (let n = node.parent; n; n = n.parent) {
      if (ts.isJsxElement(n) && n.openingElement.attributes.properties.some(a => ts.isJsxAttribute(a) && a.name.getText(source) === "id" && a.initializer?.getText(source) === '"payroll-print-report"')) return true;
    }
    return false;
  };
  const visit = node => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /(?:bg|text|border)-(?:blue|orange|red|green|amber|emerald|yellow|slate|gray|zinc|indigo|purple|teal|cyan)-\d/.test(node.text)) report(node, "Couleur utilitaire hors des tokens sémantiques");
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(source);
      const attrs = node.attributes.properties.filter(ts.isJsxAttribute).map(a => a.name.getText(source));
      if (name === "PageHeader") counts.pageHeaders++;
      if (name === "Button") counts.buttons++;
      if (name === "Table") {
        counts.tables++;
        if (!attrs.includes("aria-label") && !attrs.includes("aria-labelledby")) report(node, "Table sans nom accessible");
      }
      if (["h1", "table", "button"].includes(name)) {
        const normalized = file.replaceAll("\\", "/");
        if (name === "h1" && normalized === "src/components/PageHeader.tsx") { /* shared primitive */ }
        else if (name === "h1" && ["src/pages/Login.tsx", "src/pages/ResetPassword.tsx"].includes(normalized)) counts.authHeadings++;
        else if (["h1", "table"].includes(name) && normalized === "src/pages/HrReporting.tsx" && isPrint(node)) counts.printTables += Number(name === "table");
        else report(node, `<${name}> natif hors des primitives et des exceptions documentées`);
      }
      if (new Set(attrs).size !== attrs.length) report(node, "Attribut JSX dupliqué");
    }
    if (ts.isCallExpression(node) && /^(?:window\.)?(?:alert|confirm|prompt)$/.test(node.expression.getText(source))) report(node, "Dialogue natif du navigateur");
    ts.forEachChild(node, visit);
  };
  visit(source);
}
console.log(JSON.stringify({ ...counts, issues }, null, 2));
process.exitCode = issues.length ? 1 : 0;
