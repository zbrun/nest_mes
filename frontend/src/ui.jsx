export function DataTable({ headers, rows }) {
  return (
    <div className="table-scroll">
      <table>
        <thead><tr>{headers.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(([id, ...cells], row) => (
          <tr key={`${id}-${row}`}>
            <th scope="row">{id}</th>
            {cells.map((cell, column) => <td key={headers[column + 1]}>{cell}</td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function SectionHeader({ title, description, children }) {
  return <div className="section-header"><div><h2>{title}</h2><p>{description}</p></div>{children}</div>;
}
