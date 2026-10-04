'use strict';

// Benchmark-facing alias for the production reranker, so the harness A/Bs the
// exact code the app ships. See main/embed/reranker.js.

module.exports = require('../main/embed/reranker');
