---
"@confect/cli": patch
---

When an impl does not use its sibling spec at runtime, `confect codegen` and `confect dev` no longer tell you it "does not import its sibling spec" when it does. They now say it does not use the spec at runtime, and that the build drops an import that no value refers to, such as one used only as a type or shadowed by a declaration of the same name, so a local `const notesSpec = …` that hides `import notesSpec from "./notes.spec"` is no longer reported as a missing import.
