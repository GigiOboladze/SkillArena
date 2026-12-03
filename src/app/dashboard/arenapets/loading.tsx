export default function Loading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading ArenaPets">
      <div className="sa-skeleton h-12 w-72 rounded-[1rem]" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[380px_1fr]">
        <div className="sa-skeleton h-[420px] rounded-[1.1rem]" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="sa-skeleton h-56 rounded-[1.1rem]" />
          ))}
        </div>
      </div>
    </div>
  );
}
