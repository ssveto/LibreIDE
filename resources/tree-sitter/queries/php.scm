; Tree-sitter definition query for PHP.
;
; Standard query syntax only; see javascript.scm for the rationale.

(class_declaration
  name: (name) @name) @definition.class

(interface_declaration
  name: (name) @name) @definition.interface

(trait_declaration
  name: (name) @name) @definition.interface

(function_definition
  name: (name) @name) @definition.function

(method_declaration
  name: (name) @name) @definition.method

(namespace_definition
  name: (namespace_name) @name) @definition.module
