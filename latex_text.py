"""Converts the LaTeX used in the question banks to plain Unicode text.

Telegram polls can't render formulas, so `\\frac{x^2}{3}` becomes `x²/3`.
"""
import re

_TOKEN = re.compile(r"\\[A-Za-z]+|\\.|\s+|.", re.DOTALL)

# Inline \( \), display \[ \] and $$ $$, and top-level environments
_MATH = re.compile(
    r"\\\((.*?)\\\)|\\\[(.*?)\\\]|\$\$(.*?)\$\$|(\\begin\{([a-z]+\*?)\}.*?\\end\{\5\})",
    re.DOTALL,
)

_SYMBOLS = {
    "circ": "°", "infty": "∞", "cdot": "·", "times": "×", "div": ":", "pm": "±", "mp": "∓",
    "lt": "<", "gt": ">", "le": "≤", "leq": "≤", "leqslant": "≤", "ge": "≥", "geq": "≥",
    "geqslant": "≥", "ne": "≠", "neq": "≠", "approx": "≈", "sim": "∼", "equiv": "≡",
    "in": "∈", "notin": "∉", "cup": "∪", "cap": "∩", "subset": "⊂", "varnothing": "∅",
    "emptyset": "∅", "angle": "∠", "triangle": "△", "Box": "□", "bigcirc": "○",
    "perp": "⊥", "parallel": "∥", "to": "→", "rightarrow": "→", "Rightarrow": "⇒",
    "int": "∫", "sum": "∑", "ldots": "…", "dots": "…", "cdots": "…", "prime": "′",
    "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "varepsilon": "ε", "epsilon": "ε",
    "theta": "θ", "lambda": "λ", "mu": "μ", "nu": "ν", "pi": "π", "rho": "ρ", "sigma": "σ",
    "tau": "τ", "varphi": "φ", "phi": "φ", "psi": "ψ", "omega": "ω", "Delta": "Δ", "Omega": "Ω",
    "quad": " ", "qquad": " ",
}
_FUNCTIONS = {"sin", "cos", "tan", "tg", "ctg", "cot", "arcsin", "arccos", "arctg",
              "log", "lg", "ln", "lim", "max", "min"}
# Commands that only affect looks: their argument is printed as it is
_TRANSPARENT = {"mathbf", "mathrm", "mathit", "mathord", "mathop", "text", "textbf",
                "textit", "operatorname", "overline", "boldsymbol"}
_IGNORED = {"left", "right", "limits", "displaystyle", "textstyle", "big", "Big", "bigl", "bigr"}

_SUP = dict(zip("0123456789+-−=()nixyabcdekmpt", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ⁿⁱˣʸᵃᵇᶜᵈᵉᵏᵐᵖᵗ"))
_SUB = dict(zip("0123456789+-−=()nixaekmpt", "₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎ₙᵢₓₐₑₖₘₚₜ"))


class _Parser:
    def __init__(self, src: str):
        self.tokens = _TOKEN.findall(src)
        self.pos = 0

    def peek(self) -> str:
        return self.tokens[self.pos] if self.pos < len(self.tokens) else ""

    def next(self) -> str:
        token = self.peek()
        self.pos += 1
        return token

    def skip_space(self) -> None:
        while self.peek().isspace():
            self.pos += 1

    def group(self, close: str = "}") -> str:
        out = self.sequence(close)
        self.next()
        return out

    def raw_group(self) -> str:
        """Argument of \\begin / \\end: a plain name in braces."""
        self.skip_space()
        if self.peek() != "{":
            return ""
        self.next()
        name = ""
        while self.peek() not in ("}", ""):
            name += self.next()
        self.next()
        return name

    def argument(self) -> str:
        self.skip_space()
        if self.peek() == "{":
            self.next()
            return self.group().strip()
        return self.atom("").strip()

    def sequence(self, close: str = "") -> str:
        out = ""
        while self.peek() and self.peek() != close:
            out += self.atom(out)
        return out

    def _followed_by_operand(self) -> bool:
        i = self.pos
        while i < len(self.tokens) and self.tokens[i].isspace():
            i += 1
        token = self.tokens[i] if i < len(self.tokens) else ""
        return bool(re.match(r"[\w(]", token)) or token in (r"\pi", r"\sqrt", r"\alpha", r"\beta")

    def _fraction(self, before: str) -> str:
        top, bottom = self.argument(), self.argument()
        if re.search(r"(?<!^)[+\-−/]|\s", top):
            top = f"({top})"
        if not re.fullmatch(r"\d+(,\d+)?|\w[⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]*|√\w+", bottom):
            bottom = f"({bottom})"
        out = f"{top}/{bottom}"
        if re.search(r"\d$", before) and re.fullmatch(r"\d+/\d+", out):
            return f" {out}"                       # mixed number: 1 2/5
        if self._followed_by_operand() or re.search(
                r"([₀-₉]|sin|cos|tg|ln|lg)\s*$", before):
            return f"({out})"                      # (2/3)x, not 2/3x; log₅(5/7)
        return out

    def _root(self) -> str:
        self.skip_space()
        degree = ""
        if self.peek() == "[":
            self.next()
            degree = _script(self.group("]"), _SUP, "^")
        body = self.argument()
        simple = re.fullmatch(r"\d+(,\d+)?|\w", body)
        if not simple or self._followed_by_operand():
            body = f"({body})"
        return f"{degree}√{body}"

    def atom(self, before: str) -> str:
        token = self.next()
        if token == "{":
            return self.group()
        if token in ("}", "&", "$"):
            return ""
        if token in ("^", "_"):
            arg = self.argument()
            if token == "^" and arg in ("°", "′"):
                return arg
            return _script(arg, _SUP if token == "^" else _SUB, token)
        if token.isspace() or token == "~":
            return " "
        if not token.startswith("\\") or len(token) < 2:
            return token
        name = token[1:]
        if name in ("frac", "dfrac", "tfrac"):
            return self._fraction(before)
        if name == "sqrt":
            return self._root()
        if name in ("overrightarrow", "vec"):
            arg = self.argument()
            return arg + "\u20d7"
        if name == "begin":
            env = self.raw_group()
            if env == "array":
                self.raw_group()
            return ""
        if name == "end":
            self.raw_group()
            return ""
        if name in _IGNORED:
            if name in ("left", "right") and self.peek() == ".":
                self.next()
            return ""
        if name in _TRANSPARENT:
            arg = self.argument()
            return _spaced(arg, before) if arg in _FUNCTIONS else arg
        if name in _FUNCTIONS:
            return _spaced(name, before)
        if name in _SYMBOLS:
            return _SYMBOLS[name]
        if name == "\\":
            return "\n"
        if name in (" ", ",", ";", ":"):
            return " "
        if name == "!":
            return ""
        return name


def _spaced(name: str, before: str) -> str:
    return f" {name}" if re.search(r"[^\W\d_]$|[)/²³]$|/\d+$", before) else name


def _script(arg: str, table: dict[str, str], mark: str) -> str:
    compact = arg.replace(" ", "")
    allowed = set(table) | ({","} if mark == "_" else set())
    if compact and set(compact) <= allowed:
        return "".join(table.get(ch, ch) for ch in compact)
    return f"{mark}{compact}" if len(compact) == 1 else f"{mark}({arg})"


def _convert(src: str) -> str:
    out = _Parser(src).sequence()
    rows = [re.sub(r"\s+", " ", row).strip() for row in out.split("\n")]
    rows = [_tidy(row) for row in rows if row]
    if len(rows) > 1 and rows[0].startswith("{"):
        # A system of equations: one row per line behind a tall brace
        rows[0] = rows[0][1:].strip()
        braces = ["⎧", *["⎨"] * (len(rows) - 2), "⎩"]
        return "\n" + "\n".join(f"{b} {row}" for b, row in zip(braces, rows)) + "\n"
    return " ".join(rows)


def _tidy(formula: str) -> str:
    formula = re.sub(r"\s*([≤≥<>≠≈])\s*", r" \1 ", formula)
    formula = re.sub(r"(∠|△) ", r"\1", formula)
    formula = re.sub(r" ?· ?", "·", formula)
    formula = re.sub(r"(sin|cos|tg|ln|lg|log[₀-₉,]+)(?=[0-9a-zα-ω√])", r"\1 ", formula)
    formula = re.sub(r"π (?=[a-z](?![a-z]))", "π", formula)     # "\\pi k" needs its space only in LaTeX
    return formula.strip()


def latex_to_text(text: str) -> str:
    """Replace every formula in `text`; text outside formulas is left alone."""
    def repl(m: re.Match) -> str:
        return _convert(next(g for g in m.groups()[:4] if g is not None))

    out = _MATH.sub(repl, text)
    if out == text:
        return text
    # "9 см \\(^2\\)" puts the power in a formula of its own
    out = re.sub(r"(?<=\w) (?=[⁰¹²³⁴⁵⁶⁷⁸⁹°](?!√))", "", out)
    out = re.sub(r" +([,.;?])", r"\1", out)          # "точка \\(A\\) , яка"
    return re.sub(r" *\n *", "\n", out).strip()
