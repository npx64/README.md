/**
 * GitHub-style math for micromark.
 *
 * Generic `$…$` extensions turn "costs $5, not $10" into an equation. GitHub is
 * stricter: the dollars must hug the content, and may not touch a letter or
 * digit on the outside. These constructs implement those rules:
 *
 *   $x$      $`x`$      $$x$$      and a block fenced by lines of `$$`
 */
const DOLLAR = 36;
const BACKTICK = 96;
const BACKSLASH = 92;

const isEol = (c) => c !== null && c < -2;
const isSpace = (c) => c === null || c < 0 || c === 32;
const isWord = (c) => c !== null && c > 0 && /[\p{L}\p{N}]/u.test(String.fromCodePoint(c));

const mathText = {
  name: 'ghMathText',
  previous(code) {
    return code !== DOLLAR && code !== BACKSLASH && !isWord(code);
  },
  tokenize(effects, ok, nok) {
    let size = 0;
    let ticked = false;
    let last = null;

    return (code) => {
      effects.enter('ghMathText');
      effects.enter('ghMathData');
      return open(code);
    };

    function open(code) {
      if (code === DOLLAR && size < 2) {
        effects.consume(code);
        size++;
        return open;
      }
      if (code === DOLLAR) return nok(code);
      if (size === 1) {
        if (isSpace(code)) return nok(code);
        if (code === BACKTICK) {
          ticked = true;
          effects.consume(code);
          return data;
        }
      }
      return data(code);
    }

    function data(code) {
      if (code === null) return nok(code);
      if (isEol(code)) {
        effects.exit('ghMathData');
        effects.enter('lineEnding');
        effects.consume(code);
        effects.exit('lineEnding');
        effects.enter('ghMathData');
        last = code;
        return data;
      }
      if (code === DOLLAR) {
        if (ticked ? last !== BACKTICK : size === 1 && isSpace(last)) {
          return ticked ? consume(code) : nok(code);
        }
        effects.consume(code);
        return size === 2 ? closeSecond : after;
      }
      if (code === BACKSLASH) {
        effects.consume(code);
        last = code;
        return escaped;
      }
      return consume(code);
    }

    function consume(code) {
      effects.consume(code);
      last = code;
      return data;
    }

    function escaped(code) {
      return code === null || isEol(code) ? data(code) : consume(code);
    }

    function closeSecond(code) {
      if (code !== DOLLAR) return data(code);
      effects.consume(code);
      return after;
    }

    function after(code) {
      if (code === DOLLAR || (size === 1 && isWord(code))) return nok(code);
      effects.exit('ghMathData');
      effects.exit('ghMathText');
      return ok(code);
    }
  },
};

/** `$$`, optional trailing spaces, end of line. */
const fenceLine = {
  partial: true,
  tokenize(effects, ok, nok) {
    let size = 0;
    return (code) => {
      effects.enter('ghMathFence');
      return lead(code);
    };
    function lead(code) {
      if (code === 32 || code === -1 || code === -2) {
        effects.consume(code);
        return lead;
      }
      return sequence(code);
    }
    function sequence(code) {
      if (code === DOLLAR && size < 2) {
        effects.consume(code);
        size++;
        return sequence;
      }
      return size === 2 ? trail(code) : nok(code);
    }
    function trail(code) {
      if (code === null || isEol(code)) {
        effects.exit('ghMathFence');
        return ok(code);
      }
      if (code === 32 || code === -1 || code === -2) {
        effects.consume(code);
        return trail;
      }
      return nok(code);
    }
  },
};

const nonLazyLine = {
  partial: true,
  tokenize(effects, ok, nok) {
    const self = this;
    return (code) => {
      if (code === null) return nok(code);
      effects.enter('lineEnding');
      effects.consume(code);
      effects.exit('lineEnding');
      return (next) => (self.parser.lazy[self.now().line] ? nok(next) : ok(next));
    };
  },
};

const mathFlow = {
  name: 'ghMathFlow',
  concrete: true,
  tokenize(effects, ok, nok) {
    const self = this;
    return (code) => {
      effects.enter('ghMathFlow');
      return effects.attempt(fenceLine, opened, nok)(code);
    };
    function opened(code) {
      return self.interrupt ? ok(code) : atBreak(code);
    }
    function atBreak(code) {
      return code === null ? done(code) : effects.attempt(nonLazyLine, lineStart, done)(code);
    }
    function lineStart(code) {
      return effects.attempt(fenceLine, done, contentStart)(code);
    }
    function contentStart(code) {
      if (code === null || isEol(code)) return atBreak(code);
      effects.enter('ghMathValue');
      return content(code);
    }
    function content(code) {
      if (code === null || isEol(code)) {
        effects.exit('ghMathValue');
        return atBreak(code);
      }
      effects.consume(code);
      return content;
    }
    function done(code) {
      effects.exit('ghMathFlow');
      return ok(code);
    }
  },
};

export const mathSyntax = { text: { [DOLLAR]: mathText }, flow: { [DOLLAR]: mathFlow } };

export const mathFromMarkdown = {
  enter: {
    ghMathText(token) {
      this.enter({ type: 'inlineMath', value: '', display: false }, token);
    },
    ghMathFlow(token) {
      this.enter({ type: 'math', value: '' }, token);
    },
  },
  exit: {
    ghMathText(token) {
      const node = this.stack[this.stack.length - 1];
      const raw = this.sliceSerialize(token);
      node.display = raw.startsWith('$$');
      const trim = node.display || raw[1] === '`' ? 2 : 1;
      node.value = raw.slice(trim, -trim);
      this.exit(token);
    },
    ghMathValue(token) {
      this.stack[this.stack.length - 1].value += this.sliceSerialize(token) + '\n';
    },
    ghMathFlow(token) {
      this.exit(token);
    },
  },
};

const code = (kind, value) => ({
  type: 'element',
  tagName: 'code',
  properties: { className: ['language-math-' + kind] },
  children: [{ type: 'text', value }],
});

export const mathToHast = {
  inlineMath: (state, node) => code(node.display ? 'display' : 'inline', node.value),
  math: (state, node) => ({
    type: 'element',
    tagName: 'p',
    properties: {},
    children: [code('display', node.value)],
  }),
};
