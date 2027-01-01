const SEPARATOR = /,(?![^[\]]*\])(?!\s*[<>=!~])/;

export const parsePackages = (text: string) => [
  ...new Set(
    text
      .split(SEPARATOR)
      .map((name) => name.trim())
      .filter(Boolean),
  ),
];
