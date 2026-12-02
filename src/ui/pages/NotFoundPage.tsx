import { Link } from 'react-router-dom';
export default function NotFoundPage() {
  return (
    <div className="card p-6">
      <h1 className="font-display text-2xl mb-2">Page not found</h1>
      <Link to="/" className="btn btn-primary">Back to characters</Link>
    </div>
  );
}
