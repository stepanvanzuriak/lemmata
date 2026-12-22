export const MODULE_INSTRUCTIONS = `Modules: any card in the project can import a python, lean or cpp card that has a module name (\`import name\`, or \`#include "name.hpp"\` in C++: inline or template functions, no main). Before coding, search get_module_index and import what exists. Put reusable definitions and lemmas in modules, without sorry and with Python demo code under \`if __name__ == "__main__":\`. Try a module change with the modules argument of check_python, check_lean or check_cpp before saving it.`;

export const CODE_INSTRUCTIONS = `Code:
- Python: find APIs with search_python. List packages beyond numpy, sympy, matplotlib and manim on the card.
- Lean: import Mathlib, or core Lean if it is unavailable, and say so. Before proving a lemma, look for it with search_lean in several phrasings and confirm its statement with mode check. Never guess names.
- C++: for computations too heavy for Python. For a result that counts as proof use exact or interval arithmetic (such as flint), never floating point. \`#include "lemmata.hpp"\` provides lemmata::param<T>, checkpoint, resume, save, load, save_vector, load_vector<T> and verify.
- Long runs: set timeout_minutes above the default, use run_card with background and collect with wait_card. Save state with lemmata.checkpoint(state) and start from lemmata.resume(default), so a run that times out can continue. Split independent cases into params. Profile before optimizing.
- Costly results: lemmata.save(name, obj) in the card that builds them, lemmata.load(name) where they are used, with format="json" or "raw" (numpy arrays) to share them with C++. A separate checker card calls lemmata.verify(name).
- Pictures, when they help: matplotlib in a python card, with titles and axis labels, projection="3d" for 3D, at most 8 figures, left open (no show or close). Look at what run_card returns and fix it.`;

export const SOURCE_INSTRUCTIONS = `Sources: when a step rests on a published result, or you are out of ideas, use search_literature. It gives only abstracts: add_paper, then read_paper, for the argument itself; add_repository, then read_repository and search_repository, for code or formal proofs. Imported code is unchecked until its verification status says otherwise. Cite arXiv:<id> or the link, and never invent references.`;

export const ROUTE_INSTRUCTIONS = `Routes:
- An AI route is carried out by agents and rarely read by the user. Keep it short: a one-line title, then a few lines with the key idea, the main steps and where it may break. No background or motivation.
- A human route (assignee human) is the user's own work, to learn something. Create one only when the user asks for it. Never work on, edit, duplicate or wait for one. Once it is accepted, use and cite its answer notes. Asked for help with one, give a hint, not the answer.`;
