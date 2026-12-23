import { Link, useLocation, type LinkProps } from 'react-router';

export function experimentPath(to: string, experimentId: string | null) {
  if (!experimentId) return to;
  const [pathname, query] = to.split('?');
  const search = new URLSearchParams(query);
  search.set('experiment', experimentId);
  return `${pathname}?${search}`;
}

export function ExperimentLink({
  to,
  experimentId,
  ...props
}: Omit<LinkProps, 'to' | 'state'> & {
  to: string;
  experimentId?: string;
}) {
  const { pathname, search, state } = useLocation();
  const current = new URLSearchParams(search).get('experiment');
  return (
    <Link
      {...props}
      to={experimentPath(to, experimentId ?? current)}
      state={
        experimentId && experimentId !== current
          ? { returnTo: pathname + search }
          : state
      }
    />
  );
}
