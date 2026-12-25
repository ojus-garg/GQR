// Shell only (Stage 6). Public business page: menu/services, offers,
// featured item, Google review link; loyalty via WhatsApp OTP.
export default async function ShopPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-2xl font-bold">Shop: {slug}</h1>
      <p className="mt-2 text-neutral-600">
        Public shop pages arrive in Stage 6. This page is an honest
        placeholder — no business data is loaded yet.
      </p>
    </main>
  );
}
