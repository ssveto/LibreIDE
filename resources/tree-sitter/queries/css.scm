; Tree-sitter definition query for CSS.
;
; Selectors that open a rule set become chunk boundaries; declarations inside
; the block stay with their selector. Standard query syntax only; see
; javascript.scm for the rationale.

(rule_set
  (selectors) @name) @definition.selector
