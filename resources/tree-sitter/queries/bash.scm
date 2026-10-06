; Tree-sitter definition query for Bash.
;
; Standard query syntax only; see javascript.scm for the rationale.

(function_definition
  name: (word) @name) @definition.function
