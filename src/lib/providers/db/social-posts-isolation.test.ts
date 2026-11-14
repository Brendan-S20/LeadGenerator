import { memoryBlogStore } from "./blog-posts";
import { memorySocialPostsStore } from "./social-posts";
import { defineSocialIsolationSuite } from "./social-posts.isolation";

// The 0065 store-layer isolation suite over the in-memory stores. The run
// over the postgres adapters is social-posts.pg.test.ts.
defineSocialIsolationSuite("memory", async () => ({
  social: memorySocialPostsStore(),
  blog: memoryBlogStore(),
  a: "alpha-plumbing",
  b: "bravo-plumbing",
}));
