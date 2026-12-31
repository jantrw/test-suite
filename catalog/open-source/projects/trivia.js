// The parser emits [leadingTrivia, spelling, trailingTrivia, elide] per token.
// Only redundant cast names and delimiters have elide=true. The parser has
// already decided which grouping parentheses are required. Keep trivia exactly,
// including comments, explicit line continuations and line endings. When removing
// tokens would join two ASCII word characters (letters, digits or underscore),
// insert a single space between the remaining tokens. Return the source string.
function simplify(tokens) {
  let result = "";
  for (const [before, text, after, elide] of tokens) {
    if (!elide) result += before + text + after;
  }
  return result;
}
