export default function Home() {
  return (
    <main>
      <h1>CustomerReady</h1>
      <p>
        Requests reaching this route were not rewritten by the middleware, which means the host
        header did not match the control domain, a tenant subdomain, or a known custom domain.
      </p>
    </main>
  );
}
