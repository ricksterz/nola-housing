// The page's one h1: its topic. The wordmark in the top bar stays visible and is not a heading.
export default function PageHeading({ children, className = "" }) {
  return <h1 className={`page-title${className ? ` ${className}` : ""}`}>{children}</h1>;
}
