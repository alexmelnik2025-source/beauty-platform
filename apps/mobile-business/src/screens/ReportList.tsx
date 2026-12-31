import { createContext, useContext, useState, type ReactNode } from 'react';
import { FlatList, type FlatListProps } from 'react-native';
import { Button } from '../ui';
import { reportLabels } from './reportLabels';

export const ShowAllLabel = createContext<string>(reportLabels.pl.showAll);

function Preview<T>({
  rows,
  children,
}: {
  rows: readonly T[];
  children: (rows: readonly T[]) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const label = useContext(ShowAllLabel);
  if (!Array.isArray(rows)) return null;
  const items = rows.some((row) => row == null) ? rows.filter((row) => row != null) : rows;
  const more = !all && items.length > 5;
  return (
    <>
      {children(more ? items.slice(0, 5) : items)}
      {more && <Button kind="link" compact label={label} onPress={() => setAll(true)} />}
    </>
  );
}

export function ReportRows<T>({
  rows,
  children,
}: {
  rows: readonly T[];
  children: (row: T, index: number) => ReactNode;
}) {
  return <Preview rows={rows}>{(visible) => visible.map(children)}</Preview>;
}

export function ReportList<T>({ data, ...props }: FlatListProps<T> & { data: readonly T[] }) {
  return <Preview rows={data}>{(visible) => <FlatList {...props} data={visible} />}</Preview>;
}
