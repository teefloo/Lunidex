type ToolKey = 'pokecardex' | 'collectr' | 'dex' | 'tcgCrew' | 'pokeItem';

export type TcgToolsOverviewCopy = {
  heading: string;
  intro: string;
  tool: string;
  features: string;
  source: string;
  tools: Record<ToolKey, { summary: string; source: string }>;
};

const toolSources: Array<{ key: ToolKey; name: string; href: string }> = [
  { key: 'pokecardex', name: 'PokéCardex', href: 'https://www.pokecardex.com/app' },
  { key: 'collectr', name: 'Collectr', href: 'https://getcollectr.com/' },
  { key: 'dex', name: 'Dex', href: 'https://dextcg.com/help/collection/scanning-your-cards' },
  { key: 'tcgCrew', name: 'TCG Crew', href: 'https://tcgcrew.com/application-collection-pokemon' },
  { key: 'pokeItem', name: 'PokéItem', href: 'https://www.pokeitem.fr/application-collection-pokemon' },
];

export function TcgToolsOverview({ copy }: { copy: TcgToolsOverviewCopy }) {
  return (
    <section className="mx-auto mt-12 max-w-5xl" aria-labelledby="tcg-tools-overview-title">
      <h2 id="tcg-tools-overview-title" className="text-2xl font-extrabold tracking-tight md:text-3xl">
        {copy.heading}
      </h2>
      <p className="mt-3 max-w-4xl text-sm leading-7 text-foreground/70">{copy.intro}</p>
      <div className="mt-5 overflow-x-auto rounded-sm border border-border/60 bg-card/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" tabIndex={0}>
        <table className="w-full min-w-[720px] border-collapse text-left text-sm">
          <caption className="sr-only">{copy.heading}</caption>
          <thead className="bg-foreground text-background">
            <tr>
              <th scope="col" className="p-4 font-black">{copy.tool}</th>
              <th scope="col" className="p-4 font-black">{copy.features}</th>
              <th scope="col" className="p-4 font-black">{copy.source}</th>
            </tr>
          </thead>
          <tbody>
            {toolSources.map(({ key, name, href }) => (
              <tr key={name} className="border-t border-border/50 align-top even:bg-muted/25">
                <th scope="row" className="whitespace-nowrap p-4 font-extrabold text-foreground">{name}</th>
                <td className="p-4 leading-6 text-foreground/75">{copy.tools[key].summary}</td>
                <td className="p-4 leading-6">
                  <a href={href} target="_blank" rel="noopener noreferrer" className="font-bold text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary">
                    {copy.tools[key].source}
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
