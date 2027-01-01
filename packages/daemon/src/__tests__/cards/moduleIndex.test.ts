import { expect, it } from "vitest";
import { indexModule } from "../../cards/moduleIndex.js";

it("outlines Python declarations without indexing strings, methods or nested functions", () => {
  const source = `import functools
text = """
def fake():
    pass
"""
@functools.cache
def square(x):
    """Square a number."""
    def inner():
        return x * x
    return inner()

class Box:
    def method(self):
        return 1

async def fetch():
    return 2

VALUE = 3`;
  const entries = indexModule(source, "python");
  expect(entries.map((e) => e.name)).toEqual(["square", "Box", "fetch"]);
  const read = (index: number) => {
    const e = entries[index]!;
    return source
      .split("\n")
      .slice(e.startLine - 1, e.endLine)
      .join("\n");
  };
  expect(read(0)).toBe(`@functools.cache
def square(x):
    """Square a number."""
    def inner():
        return x * x
    return inner()`);
  expect(read(1)).toBe(`class Box:
    def method(self):
        return 1`);
  expect(read(2)).toBe("async def fetch():\n    return 2");
});

it("outlines Lean namespace declarations and attributes, respecting nested comments and command boundaries", () => {
  const source = `import Mathlib
/- outer
/- nested -/
theorem fake : True := by trivial
-/
namespace Tools
section Local
variable (n : Nat)
@[simp]
theorem identity : n = n := by
  rfl

def text := "def fake := 2"
end Local
namespace Inner
private def twice (n : Nat) := n + n
end Inner
instance : Inhabited Nat := ⟨0⟩
end Tools
def outside := 1`;
  const entries = indexModule(source, "lean");
  expect(entries.map((e) => e.name)).toEqual([
    "Tools.identity",
    "Tools.text",
    "Tools.Inner.twice",
    "outside",
  ]);
  expect(entries[0]!.context).toEqual(["namespace Tools", "section Local"]);
  const first = entries[0]!;
  expect(
    source
      .split("\n")
      .slice(first.startLine - 1, first.endLine)
      .join("\n"),
  ).toBe("@[simp]\ntheorem identity : n = n := by\n  rfl");
  expect(
    source.split("\n").slice(entries[2]!.startLine - 1, entries[2]!.endLine),
  ).toEqual(["private def twice (n : Nat) := n + n"]);
});

it("keeps multiline Python decorators and signatures with their function", () => {
  const source = `@decorate(
    value=1,
)
def example(
    n: int,
):
    return n

def next_one():
    return 0`;
  const entries = indexModule(source, "python");
  expect(entries.map((e) => e.name)).toEqual(["example", "next_one"]);
  expect(entries[0]).toMatchObject({ startLine: 1, endLine: 7 });
});

it("outlines C++ declarations in namespaces, skipping members, prototypes, comments and strings", () => {
  const source = `#include <vector>
#define SQUARE(x) ((x) * (x))
// int commented(int x) { return x; }
namespace grid {
constexpr long long LIMIT = 1'000'000;
using Row = std::vector<int>;
int prototype(int);

/* struct Fake { }; */
template <class T>
struct Box : Base<T> {
  int member(int y) { return y; }
};

inline long long area(const Row& r,
                      int k) {
  const char* s = "}{";
  return r.size() * k;
}
enum class Color : int { Red, Green };
}

static const std::vector<int> PRIMES = {2, 3, 5};
auto twice = [](int x) { return 2 * x; };
bool operator==(const grid::Box<int>&, const grid::Box<int>&) { return true; }`;
  const entries = indexModule(source, "cpp");
  expect(entries.map((e) => [e.name, e.kind, e.startLine, e.endLine])).toEqual([
    ["SQUARE", "macro", 2, 2],
    ["grid::LIMIT", "const", 5, 5],
    ["grid::Row", "using", 6, 6],
    ["grid::Box", "struct", 10, 13],
    ["grid::area", "function", 15, 19],
    ["grid::Color", "enum", 20, 20],
    ["PRIMES", "const", 23, 23],
    ["twice", "variable", 24, 24],
    ["operator==", "function", 25, 25],
  ]);
  expect(entries[4]!.signature).toBe(
    "inline long long area(const Row& r, int k)",
  );
  expect(entries[4]!.context).toEqual(["namespace grid {"]);
});
