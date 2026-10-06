; Tree-sitter definition query for JavaScript.
;
; Captures declaration names so the chunker can align chunk boundaries to real
; declarations. Only standard tree-sitter query syntax is used (no editor
; predicates like #strip!/#select-adjacent!) so web-tree-sitter can compile it.
;
; Nested definitions (a function inside a function, a method inside a class)
; are pruned by main/embed/treeSitter.js's outermost-range filter, so these
; captures may be liberal.

(function_declaration
  name: (identifier) @name) @definition.function

(generator_function_declaration
  name: (identifier) @name) @definition.function

(class_declaration
  name: (identifier) @name) @definition.class

(method_definition
  name: (property_identifier) @name) @definition.method

(variable_declarator
  name: (identifier) @name) @definition.var
