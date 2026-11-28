import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="boundary">
      <h1>Page not found</h1>
      <p>This address does not exist.</p>
      <p>
        <Link className="button primary" href="/">
          Go to the start page
        </Link>
      </p>
    </main>
  );
}
