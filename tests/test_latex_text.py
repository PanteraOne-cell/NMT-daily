import pytest
from latex_text import latex_to_text


@pytest.mark.parametrize("src, expected", [
    (r"\(\frac{x^2+5}{3x^2}\)", "(x²+5)/(3x²)"),
    (r"\(-\frac 29\)", "-2/9"),
    (r"\(2\frac 15\)", "2 1/5"),                      # mixed number
    (r"\(\frac 23x\)", "(2/3)x"),                     # not 2/(3x)
    (r"\(\log_5\frac 57\)", "log₅(5/7)"),
    (r"\(25^{\log_5 2+1}\)", "25^(log₅ 2+1)"),
    (r"\(\sqrt{x-2}\)", "√(x-2)"),
    (r"\(2\sqrt{3}\)", "2√3"),
    (r"\(\sqrt[3]{7}\)", "³√7"),
    (r"\(x^{-4}\)", "x⁻⁴"),
    (r"\(0{,}25\)", "0,25"),
    (r"\(60^\circ\)", "60°"),
    (r"\(8\sqrt{3}\) см \(^2\)", "8√3 см²"),
    (r"\(\left(-\infty;\ \frac 32\right)\)", "(-∞; 3/2)"),
    (r"\(S=\mathop{\int}\limits_0^1 2^x dx\)", "S=∫₀¹ 2ˣ dx"),
    (r"\(2\sin^2 x\cos^2 x\)", "2sin² x cos² x"),
    (r"\(\sin\frac{3\pi}{2}=-1\)", "sin(3π/2)=-1"),
    (r"\(x=\pi+2\pi k\)", "x=π+2πk"),
    (r"\(\log_{0{,}7}0{,}7\)", "log₀,₇ 0,7"),
    (r"точка \(A\) , яка", "точка A, яка"),
    ("ціна $5 і {дужки}", "ціна $5 і {дужки}"),       # no formula: untouched
])
def test_formulas(src, expected):
    assert latex_to_text(src) == expected


def test_system_of_equations_takes_a_line_per_row():
    src = (r"Розв'яжіть \begin{gather*} \left\{\begin{array}{l} x\ge -4,\\ 2x\lt 5. "
           r"\end{array}\right. \end{gather*}")
    assert latex_to_text(src) == "Розв'яжіть\n⎧ x ≥ -4,\n⎩ 2x < 5."
