type Category = { name: string; href: string };

export default function ProductBreadcrumbs({ category, name }: { category?: Category; name: string }) {
  const links: { name: string; href?: string }[] = [
    { name: "TrendEco", href: "/" },
    ...(category ? [category] : []),
    { name },
  ];

  return (
    <nav aria-label="Ścieżka nawigacji" className="mx-auto mb-4 max-w-5xl text-sm">
      <ol itemScope itemType="https://schema.org/BreadcrumbList" className="flex flex-wrap gap-2">
        {links.map((link, index) => (
          <li key={index} itemProp="itemListElement" itemScope itemType="https://schema.org/ListItem">
            {index > 0 && <span aria-hidden="true">/ </span>}
            {link.href ? (
              <a itemProp="item" href={link.href} className="underline">
                <span itemProp="name">{link.name}</span>
              </a>
            ) : (
              <span itemProp="name" aria-current="page">{link.name}</span>
            )}
            <meta itemProp="position" content={String(index + 1)} />
          </li>
        ))}
      </ol>
    </nav>
  );
}
