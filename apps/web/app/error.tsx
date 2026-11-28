'use client';

// The error is not shown or logged: its text could contain data from a request.
export default function ErrorBoundary({ reset }: Readonly<{ reset: () => void }>) {
  return (
    <main className="boundary">
      <h1>Something went wrong on this page</h1>
      <p>Nothing was started again. Reloading reads the current state from the server.</p>
      <div className="buttons">
        <button type="button" className="button primary" onClick={reset}>
          Try showing the page again
        </button>
        <a className="button" href="/">
          Go to the start page
        </a>
      </div>
    </main>
  );
}
