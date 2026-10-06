; Tree-sitter definition query for TypeScript. Also used for TSX (the TSX
; grammar is the TypeScript grammar plus JSX, so the same captures apply).
;
; Standard query syntax only; see javascript.scm for the rationale.

(function_declaration
  name: (identifier) @name) @definition.function

(generator_function_declaration
  name: (identifier) @name) @definition.function

(class_declaration
  name: (type_identifier) @name) @definition.class

(abstract_class_declaration
  name: (type_identifier) @name) @definition.class

(interface_declaration
  name: (type_identifier) @name) @definition.interface

(type_alias_declaration
  name: (type_identifier) @name) @definition.type

(enum_declaration
  name: (identifier) @name) @definition.enum

(method_definition
  name: (property_identifier) @name) @definition.method

(function_signature
  name: (identifier) @name) @definition.function

(method_signature
  name: (property_identifier) @name) @definition.method

(variable_declarator
  name: (identifier) @name) @definition.var

(module
  name: (identifier) @name) @definition.module
