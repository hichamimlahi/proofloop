'use strict';

// Temporary contract stub; Membre 2 supplies the production secret masking.
function mask(value) {
  return String(value ?? '');
}

module.exports = { mask };
