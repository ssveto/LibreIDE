; Tree-sitter definition query for Python.
;
; Standard query syntax only; see javascript.scm for the rationale.

(function_definition
  name: (identifier) @name) @definition.function

(class_definition
  name: (identifier) @name) @definition.class
