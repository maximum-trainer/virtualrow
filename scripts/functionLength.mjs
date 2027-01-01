// The small-functions ratchet (see agents.md "Small functions"): measure every
// function in a TypeScript source, and check the long ones against
// ratchet/function-length.json, which may only shrink.
import ts from 'typescript';

const WRITE_HINT = '(npm run ratchet:functions -- --write)';

/** The function's own name, or null for an anonymous one. */
function ownName(node) {
  if (node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) || ts.isPrivateIdentifier(node.name))) return node.name.text;
  const parent = node.parent;
  if (parent && (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) && parent.initializer === node && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  return null;
}

const isFunctionLike = (node) =>
  (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) || ts.isConstructorDeclaration(node)) &&
  node.body !== undefined;

/**
 * Every function in `source`, keyed `file::scope/name` (methods as
 * `Class.method`, anonymous ones as `<anon>`, repeats in one scope as `#2`,
 * `#3`…), with its length in lines from its first line to its last.
 */
export function measureFunctions(source, file) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const out = [];
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line;
  const visit = (node, scope, className, seen) => {
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const name = node.name?.text ?? '<class>';
      ts.forEachChild(node, (child) => visit(child, scope, name, seen));
      return;
    }
    if (!isFunctionLike(node)) {
      ts.forEachChild(node, (child) => visit(child, scope, className, seen));
      return;
    }
    const base = ts.isConstructorDeclaration(node) ? 'constructor' : ownName(node) ?? '<anon>';
    const named = className && !ts.isArrowFunction(node) && !ts.isFunctionExpression(node) ? `${className}.${base}` : base;
    const count = (seen.get(named) ?? 0) + 1;
    seen.set(named, count);
    const label = count === 1 ? named : `${named}#${count}`;
    const path = scope ? `${scope}/${label}` : label;
    out.push({ key: `${file}::${path}`, lines: lineOf(node.end) - lineOf(node.getStart(sf)) + 1 });
    const inner = new Map();
    ts.forEachChild(node, (child) => visit(child, path, null, inner));
  };
  visit(sf, '', null, new Map());
  return out;
}

/** What breaks the ratchet: new or grown long functions, and entries to lower or drop. */
export function checkFunctionLengths(measured, ratchet) {
  const problems = [];
  const byKey = new Map(measured.map((m) => [m.key, m.lines]));
  for (const { key, lines } of measured) {
    if (lines <= ratchet.limit) continue;
    const allowed = ratchet.functions[key];
    if (allowed === undefined) problems.push(`${key} is ${lines} lines (limit ${ratchet.limit}): split it into smaller functions`);
    else if (lines > allowed) problems.push(`${key} grew from ${allowed} to ${lines} lines: split it rather than add to it`);
    else if (lines < allowed) problems.push(`${key} shrank from ${allowed} to ${lines} lines: lower its entry ${WRITE_HINT}`);
  }
  for (const key of Object.keys(ratchet.functions)) {
    const lines = byKey.get(key);
    if (lines === undefined) problems.push(`${key} no longer exists: drop its entry ${WRITE_HINT}`);
    else if (lines <= ratchet.limit) problems.push(`${key} is within the limit now: drop its entry ${WRITE_HINT}`);
  }
  return problems;
}

/**
 * The ratchet tightened to what is measured: entries lowered or dropped,
 * never raised or added (a new long function still fails the check).
 */
export function tightened(measured, ratchet) {
  const byKey = new Map(measured.map((m) => [m.key, m.lines]));
  const functions = {};
  for (const [key, allowed] of Object.entries(ratchet.functions)) {
    const lines = byKey.get(key);
    if (lines !== undefined && lines > ratchet.limit) functions[key] = Math.min(lines, allowed);
  }
  return { ...ratchet, functions };
}
