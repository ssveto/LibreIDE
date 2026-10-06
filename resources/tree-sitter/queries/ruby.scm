; Tree-sitter definition query for Ruby.
;
; Standard query syntax only; see javascript.scm for the rationale.

(method
  name: (_) @name) @definition.method

(singleton_method
  name: (_) @name) @definition.method

(class
  name: (_) @name) @definition.class

(module
  name: (_) @name) @definition.module
