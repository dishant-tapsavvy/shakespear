import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "./lib/supabase";

const AuthContext = createContext(null);
const categories = ["All", "Cold-Pressed", "Smoothies", "Detox", "Bowls"];
const previewStore = { id: "preview-store", name: "Indiranagar Juice Bar", neighborhood: "Indiranagar" };
const previewProducts = [
  { id: "preview-orange", store_id: previewStore.id, name: "Valencia Orange Sunrise", category: "Cold-Pressed", description: "Pure Valencia oranges, freshly pressed with no added water or sugar.", price: 130, emoji: "🍊", tag: "Bestseller", calories: 112 },
  { id: "preview-detox", store_id: previewStore.id, name: "ABC Miracle Detox", category: "Detox", description: "Apple, beetroot, carrot and a zing of fresh organic ginger.", price: 145, emoji: "🥕", tag: "Immunity boost", calories: 98 },
  { id: "preview-watermelon", store_id: previewStore.id, name: "Watermelon Mint Cooler", category: "Cold-Pressed", description: "Chilled watermelon pressed with garden mint and lime.", price: 99, emoji: "🍉", tag: "Hydrating", calories: 85 },
  { id: "preview-mango", store_id: previewStore.id, name: "Alphonso Mango Smoothie", category: "Smoothies", description: "Ratnagiri Alphonso blended with creamy yogurt and honey.", price: 175, emoji: "🥭", tag: "Thick & creamy", calories: 240 },
];
const imageExtensions = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

async function uploadJuiceImage(file, storeId) {
  if (!imageExtensions[file.type]) {
    return { error: "Choose a JPG, PNG, WebP, or AVIF image." };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { error: "Images must be 5 MB or smaller." };
  }

  const path = `${storeId}/${crypto.randomUUID()}.${imageExtensions[file.type]}`;
  const { error } = await supabase.storage.from("juice-images").upload(path, file, {
    cacheControl: "3600",
    contentType: file.type,
    upsert: false,
  });
  if (error) return { error: error.message };
  const { data } = supabase.storage.from("juice-images").getPublicUrl(path);
  return { path, publicUrl: data.publicUrl };
}
const roleHome = {
  customer: "/customer",
  shop_partner: "/shop",
  delivery_partner: "/delivery",
  admin: "/admin",
};

function useAuth() {
  return useContext(AuthContext);
}

function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(Boolean(supabase));

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return undefined;
    }

    let active = true;
    const loadProfile = async (user) => {
      if (!user) {
        if (active) setProfile(null);
        return;
      }
      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, role, store_id")
        .eq("id", user.id)
        .single();
      if (!active) return;
      if (error) {
        console.error("Could not load account profile:", error.message);
        setProfile(null);
      } else {
        setProfile(data);
      }
    };

    supabase.auth.getSession().then(async ({ data, error }) => {
      if (error) console.error("Could not restore session:", error.message);
      if (!active) return;
      setSession(data.session);
      await loadProfile(data.session?.user);
      if (active) setLoading(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) {
        setProfile(null);
        setLoading(false);
        return;
      }
      window.setTimeout(() => loadProfile(nextSession.user), 0);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo(() => ({ session, profile, loading }), [session, profile, loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

function SetupNotice() {
  if (supabase) return null;
  return (
    <div className="setup-notice">
      Add your Supabase project URL and anon key to <code>.env</code>, then restart the app.
      The anon key is safe for the browser when the database RLS policies are enabled.
    </div>
  );
}

function PublicHeader() {
  const { session, profile } = useAuth();
  const navigate = useNavigate();
  const destination = profile ? roleHome[profile.role] : "/login";
  return (
    <header className="topbar">
      <Link to="/" className="brand">
        <span className="brand-mark">🍊</span>
        <span><b>FreshPress</b><small>100% Cold-Pressed</small></span>
      </Link>
      <a className="header-link" href="#menu">Explore menu</a>
      <button className="button dark small" onClick={() => navigate(destination)}>
        {session ? "My account" : "Sign in"}
      </button>
    </header>
  );
}

function ProductCard({ product, addToCart }) {
  return (
    <article className="product-card">
      <div className="product-image" style={{ backgroundImage: product.image_url ? `url("${product.image_url}")` : undefined }}>
        {!product.image_url && <span>{product.emoji || "🍹"}</span>}
        <span className="product-tag">{product.tag || product.category}</span>
        <span className="rating">★ {product.rating || "4.9"}</span>
      </div>
      <div className="product-info">
        <div className="product-title"><h3>{product.name}</h3><b>₹{product.price}</b></div>
        <p>{product.description || "Freshly made with locally sourced ingredients."}</p>
        <div className="product-footer">
          <span>{product.calories ? `${product.calories} kcal` : "Fresh to order"}</span>
          <button className="button orange small" onClick={() => addToCart(product)}>＋ Add</button>
        </div>
      </div>
    </article>
  );
}

function HomePage() {
  const [products, setProducts] = useState([]);
  const [stores, setStores] = useState([]);
  const [storeId, setStoreId] = useState("");
  const [category, setCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("freshpress-cart") || "[]");
    } catch (error) {
      console.error("Could not restore saved cart:", error);
      return [];
    }
  });
  const [deliveryAddress, setDeliveryAddress] = useState(() => localStorage.getItem("freshpress-address") || "");
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [placingOrder, setPlacingOrder] = useState(false);
  const { session } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!supabase) {
      setStores([previewStore]);
      setStoreId(previewStore.id);
      setProducts(previewProducts);
      setBusy(false);
      return undefined;
    }
    let active = true;
    async function loadStorefront() {
      const [{ data: storeRows, error: storeError }, { data: productRows, error: productError }] =
        await Promise.all([
          supabase.from("stores").select("id, name, neighborhood").eq("is_active", true).order("name"),
          supabase.from("products").select("*").eq("is_available", true).order("name"),
        ]);
      if (!active) return;
      if (storeError || productError) {
        setMessage(storeError?.message || productError?.message || "Unable to load the menu.");
      } else {
        setStores(storeRows || []);
        setStoreId(storeRows?.[0]?.id || "");
        setProducts(productRows || []);
      }
      setBusy(false);
    }
    loadStorefront();
    return () => { active = false; };
  }, []);

  const visibleProducts = products.filter((product) => {
    const matchesCategory = category === "All" || product.category === category;
    const matchesSearch = `${product.name} ${product.description || ""}`.toLowerCase().includes(search.toLowerCase());
    return matchesCategory && matchesSearch && (!storeId || product.store_id === storeId);
  });
  const itemCount = cart.reduce((total, item) => total + item.quantity, 0);
  const subtotal = cart.reduce((total, item) => total + item.price * item.quantity, 0);

  useEffect(() => {
    localStorage.setItem("freshpress-cart", JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    localStorage.setItem("freshpress-address", deliveryAddress);
  }, [deliveryAddress]);

  function addToCart(product) {
    if (!supabase) {
      setMessage("This is a menu preview. Configure Supabase to place orders.");
      return;
    }
    setCart((current) => {
      const match = current.find((item) => item.id === product.id);
      if (match) return current.map((item) => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item);
      return [...current, { id: product.id, name: product.name, price: Number(product.price), quantity: 1 }];
    });
  }

  async function checkout() {
    if (!session) {
      navigate("/login?next=%2F");
      return;
    }
    if (!cart.length || !storeId) return;
    if (!deliveryAddress.trim()) {
      setMessage("Enter your delivery address before placing the order.");
      return;
    }
    setPlacingOrder(true);
    setMessage("");
    const { data: orderId, error: orderError } = await supabase.rpc("place_order", {
      target_store_id: storeId,
      target_delivery_address: deliveryAddress.trim(),
      order_lines: cart.map((item) => ({ product_id: item.id, quantity: item.quantity })),
    });
    if (orderError) {
      setMessage(orderError.message);
      setPlacingOrder(false);
      return;
    }
    setMessage(`Order #${String(orderId).slice(0, 8).toUpperCase()} placed! Follow its progress in your customer panel.`);
    setCart([]);
    setPlacingOrder(false);
  }

  return (
    <>
      <PublicHeader />
      <main className="storefront page-width">
        <section className="hero">
          <div className="hero-copy">
            <span className="eyebrow"><i /> Squeezed fresh after you order</span>
            <h1>Pure fruit.<br />Zero preservatives.<br /><em>Delivered chilled.</em></h1>
            <p>Get 20% OFF your first cold-pressed order from your nearby hub. Use code <b>FRESH20</b></p>
            <a className="button orange" href="#menu">Explore the menu <span>→</span></a>
          </div>
          <div className="hero-note"><span>🍊</span><div><b>Today's fresh pick</b><small>Valencia Orange Sunrise · ₹130</small></div></div>
        </section>

        <section className="menu-section" id="menu">
          <div className="section-heading">
            <div><span className="kicker">THE FRESH MENU</span><h2>Find your new favorite</h2></div>
            <label className="store-select">📍
              <select aria-label="Choose a nearby juice bar" value={storeId} onChange={(event) => setStoreId(event.target.value)}>
                {stores.map((store) => <option key={store.id} value={store.id}>{store.name}{store.neighborhood ? ` · ${store.neighborhood}` : ""}</option>)}
              </select>
            </label>
          </div>
          <div className="menu-tools">
            <div className="category-list">
              {categories.map((item) => (
                <button key={item} className={`category-chip ${category === item ? "selected" : ""}`} onClick={() => setCategory(item)}>{item}</button>
              ))}
            </div>
            <input className="search-field" placeholder="Search fresh juices..." value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          {!supabase && <div className="inline-message">Preview menu only. Add Supabase settings to enable checkout and partner accounts.</div>}
          {message && <div className="inline-message">{message}</div>}
          {busy ? <div className="empty-state">Loading today's fresh menu…</div> : visibleProducts.length ? (
            <div className="product-grid">
              {visibleProducts.map((product) => <ProductCard key={product.id} product={product} addToCart={addToCart} />)}
            </div>
          ) : (
            <div className="empty-state">{supabase ? "No drinks found. Choose another store or filter." : "Connect Supabase to load the FreshPress menu."}</div>
          )}
        </section>

        <section className="promise">
          <div><span className="kicker">FARM-TO-BOTTLE PROMISE</span><h2>Cold-pressed in glass.<br />Never heat pasteurized.</h2><p>Fresh produce, pressed to order and delivered chilled from your neighborhood juice bar.</p></div>
          <div className="promise-stats"><div><b>0%</b><span>Added water</span></div><div><b>100%</b><span>Raw fruits</span></div><div><b>15m</b><span>Chilled drop</span></div></div>
        </section>
      </main>
      {itemCount > 0 && supabase && (
        <aside className="cart-bar">
          <div className="cart-summary"><div><b>{itemCount} item{itemCount === 1 ? "" : "s"}</b><span> · ₹{subtotal}</span></div><input aria-label="Delivery address" placeholder="Delivery address" value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} /></div>
          <button className="button orange" onClick={checkout} disabled={placingOrder}>{placingOrder ? "Placing order…" : "Checkout →"}</button>
        </aside>
      )}
      <footer className="site-footer"><span>🍊 FreshPress</span><span>Freshly pressed, always.</span></footer>
    </>
  );
}

function LoginPage() {
  const [isSignup, setIsSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const { session, profile, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!loading && session && profile) navigate(roleHome[profile.role] || "/", { replace: true });
  }, [loading, session, profile, navigate]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    const result = isSignup
      ? await supabase.auth.signUp({ email, password, options: { data: { full_name: name } } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (result.error) {
      setMessage(result.error.message);
    } else if (isSignup && !result.data.session) {
      setMessage("Check your email to confirm your account, then sign in.");
    } else if (isSignup) {
      setMessage("Account created. Your customer panel is ready.");
    } else {
      const next = new URLSearchParams(location.search).get("next");
      if (next) navigate(next);
    }
    setBusy(false);
  }

  return (
    <>
      <PublicHeader />
      <main className="auth-page">
        <form className="auth-card" onSubmit={submit}>
          <span className="kicker">WELCOME TO FRESHPRESS</span>
          <h1>{isSignup ? "Create your account" : "Good to see you"}</h1>
          <p>Sign in to order fresh or access your partner workspace.</p>
          {isSignup && <label>Your name<input required value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" /></label>}
          <label>Email address<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label>
          <label>Password<input required type="password" minLength="8" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={isSignup ? "new-password" : "current-password"} /></label>
          {message && <div className="inline-message">{message}</div>}
          <button className="button orange full" disabled={busy || !supabase}>{busy ? "Please wait…" : isSignup ? "Create customer account" : "Sign in"}</button>
          <button type="button" className="text-button" onClick={() => { setIsSignup(!isSignup); setMessage(""); }}>
            {isSignup ? "Already have an account? Sign in" : "New to FreshPress? Create a customer account"}
          </button>
          <small className="auth-note">Partner and admin accounts are created by the FreshPress team. Sign in here to open your assigned workspace.</small>
        </form>
      </main>
    </>
  );
}

function ProtectedRoute({ roles, children }) {
  const { session, profile, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="loading-screen">Preparing your workspace…</div>;
  if (!session) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (!profile) return <div className="loading-screen">Your account profile could not be loaded. Contact FreshPress support.</div>;
  if (!roles.includes(profile.role)) return <Navigate to={roleHome[profile.role] || "/"} replace />;
  return children;
}

function PanelLayout({ title, children }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  async function signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) console.error("Could not sign out:", error.message);
    else navigate("/");
  }
  return (
    <div className="panel-shell">
      <header className="panel-topbar">
        <Link to="/" className="brand"><span className="brand-mark">🍊</span><span><b>FreshPress</b><small>Partner workspace</small></span></Link>
        <div className="panel-user"><span>{profile?.full_name || profile?.role?.replace("_", " ")}</span><button className="button light small" onClick={signOut}>Sign out</button></div>
      </header>
      <main className="panel-content page-width">
        <div className="panel-heading"><span className="kicker">FRESHPRESS WORKSPACE</span><h1>{title}</h1></div>
        {children}
      </main>
    </div>
  );
}

function CustomerPanel() {
  const { session } = useAuth();
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    supabase.from("orders").select("id, status, total, created_at, stores(name)").eq("customer_id", session.user.id).order("created_at", { ascending: false })
      .then(({ data, error: requestError }) => {
        if (requestError) setError(requestError.message);
        else setOrders(data || []);
      });
  }, [session.user.id]);
  return (
    <PanelLayout title="Your orders">
      <div className="panel-card">
        <div className="card-heading"><div><h2>Order history</h2><p>Track every freshly pressed order.</p></div><Link className="button orange small" to="/">Order juice</Link></div>
        {error && <div className="inline-message error">{error}</div>}
        <OrderTable orders={orders} />
      </div>
    </PanelLayout>
  );
}

const statusChoices = {
  shop_partner: {
    pending: ["accepted", "cancelled"],
    accepted: ["preparing", "cancelled"],
    preparing: ["ready_for_pickup"],
  },
  delivery_partner: {
    ready_for_pickup: ["picked_up"],
    picked_up: ["delivered"],
  },
  admin: ["pending", "accepted", "preparing", "ready_for_pickup", "picked_up", "delivered", "cancelled"],
};

function OrderTable({ orders, role, onUpdate, deliveryPartners, onAssign }) {
  if (!orders.length) return <div className="empty-state compact">No orders here yet.</div>;
  return (
    <div className="table-scroll"><table><thead><tr><th>Order</th><th>Placed</th><th>Store / total</th><th>Status</th>{role && <th>Update</th>}{onAssign && <th>Delivery partner</th>}</tr></thead>
      <tbody>{orders.map((order) => <tr key={order.id}>
        <td><b>#{order.id.slice(0, 8).toUpperCase()}</b></td>
        <td>{new Date(order.created_at).toLocaleString()}</td>
        <td>{order.stores?.name || "—"}<b className="table-sub">₹{order.total}</b></td>
        <td><span className={`status status-${order.status}`}>{order.status.replaceAll("_", " ")}</span></td>
        {role && <td><select className="status-select" value={order.status} onChange={(event) => onUpdate(order.id, event.target.value)}>
          <option value={order.status}>{order.status.replaceAll("_", " ")}</option>
          {(role === "admin" ? statusChoices.admin : statusChoices[role][order.status] || []).map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
        </select></td>}
        {onAssign && <td><select className="status-select" value={order.delivery_partner_id || ""} onChange={(event) => onAssign(order.id, event.target.value || null)}>
          <option value="">Unassigned</option>
          {deliveryPartners.map((partner) => <option key={partner.id} value={partner.id}>{partner.full_name || partner.id.slice(0, 8)}</option>)}
        </select></td>}
      </tr>)}</tbody>
    </table></div>
  );
}

function OrdersPanel({ role, title, assignedOnly = false }) {
  const { profile } = useAuth();
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    let query = supabase.from("orders").select("id, status, total, created_at, delivery_partner_id, stores(name)").order("created_at", { ascending: false });
    if (role === "shop_partner") query = query.eq("store_id", profile.store_id);
    if (assignedOnly) query = query.eq("delivery_partner_id", profile.id);
    const { data, error: requestError } = await query;
    if (requestError) setError(requestError.message);
    else setOrders(data || []);
  }

  useEffect(() => { refresh(); }, [profile.store_id, profile.id, role, assignedOnly]);

  async function updateStatus(orderId, status) {
    setError("");
    setNotice("");
    const { error: updateError } = await supabase.from("orders").update({ status }).eq("id", orderId);
    if (updateError) setError(updateError.message);
    else {
      setNotice("Order status updated.");
      await refresh();
    }
  }

  return (
    <PanelLayout title={title}>
      <div className="panel-card">
        <div className="card-heading"><div><h2>{role === "admin" ? "All orders" : "Active orders"}</h2><p>Manage order progress from one place.</p></div><button className="button light small" onClick={refresh}>Refresh</button></div>
        {error && <div className="inline-message error">{error}</div>}
        {notice && <div className="inline-message success">{notice}</div>}
        <OrderTable orders={orders} role={role} onUpdate={updateStatus} />
      </div>
    </PanelLayout>
  );
}

function AdminOrdersCard({ deliveryPartners }) {
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    const { data, error: requestError } = await supabase.from("orders")
      .select("id, status, total, created_at, delivery_partner_id, stores(name)")
      .order("created_at", { ascending: false });
    if (requestError) setError(requestError.message);
    else setOrders(data || []);
  }
  useEffect(() => { refresh(); }, []);

  async function updateStatus(orderId, status) {
    const { error: updateError } = await supabase.from("orders").update({ status }).eq("id", orderId);
    if (updateError) setError(updateError.message);
    else refresh();
  }
  async function assignPartner(orderId, partnerId) {
    const { error: updateError } = await supabase.from("orders").update({ delivery_partner_id: partnerId }).eq("id", orderId);
    if (updateError) setError(updateError.message);
    else {
      setNotice("Delivery assignment updated.");
      refresh();
    }
  }

  return (
    <div className="panel-card order-panel">
      <div className="card-heading"><div><h2>All orders</h2><p>Manage status and delivery assignments.</p></div><button className="button light small" onClick={refresh}>Refresh</button></div>
      {error && <div className="inline-message error">{error}</div>}
      {notice && <div className="inline-message success">{notice}</div>}
      <OrderTable orders={orders} role="admin" onUpdate={updateStatus} deliveryPartners={deliveryPartners} onAssign={assignPartner} />
    </div>
  );
}

function ShopPanel() {
  const { profile } = useAuth();
  const [products, setProducts] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadingProductId, setUploadingProductId] = useState(null);
  const [imageFile, setImageFile] = useState(null);
  const [newProduct, setNewProduct] = useState({ name: "", category: "Cold-Pressed", price: "", description: "" });

  async function refreshProducts() {
    const { data, error: requestError } = await supabase.from("products").select("id, name, category, price, is_available, image_url").eq("store_id", profile.store_id).order("name");
    if (requestError) setError(requestError.message);
    else setProducts(data || []);
  }
  useEffect(() => { refreshProducts(); }, [profile.store_id]);

  async function toggleAvailability(product) {
    const { error: updateError } = await supabase.from("products").update({ is_available: !product.is_available }).eq("id", product.id);
    if (updateError) setError(updateError.message);
    else refreshProducts();
  }

  async function addProduct(event) {
    event.preventDefault();
    setError("");
    let uploadedImage = null;
    if (imageFile) {
      uploadedImage = await uploadJuiceImage(imageFile, profile.store_id);
      if (uploadedImage.error) {
        setError(uploadedImage.error);
        return;
      }
    }

    const { error: insertError } = await supabase.from("products").insert({
      ...newProduct,
      price: Number(newProduct.price),
      store_id: profile.store_id,
      image_url: uploadedImage?.publicUrl || null,
    });
    if (insertError) {
      if (uploadedImage?.path) {
        const { error: cleanupError } = await supabase.storage.from("juice-images").remove([uploadedImage.path]);
        setError(cleanupError ? `${insertError.message} Image cleanup failed: ${cleanupError.message}` : insertError.message);
      } else {
        setError(insertError.message);
      }
    } else {
      setNotice("Menu item added.");
      setNewProduct({ name: "", category: "Cold-Pressed", price: "", description: "" });
      setImageFile(null);
      await refreshProducts();
    }
  }

  async function replaceProductImage(product, file) {
    setError("");
    setNotice("");
    setUploadingProductId(product.id);
    const uploadedImage = await uploadJuiceImage(file, profile.store_id);
    if (uploadedImage.error) {
      setError(uploadedImage.error);
      setUploadingProductId(null);
      return;
    }
    const { error: updateError } = await supabase.from("products")
      .update({ image_url: uploadedImage.publicUrl })
      .eq("id", product.id);
    if (updateError) {
      const { error: cleanupError } = await supabase.storage.from("juice-images").remove([uploadedImage.path]);
      setError(cleanupError ? `${updateError.message} Image cleanup failed: ${cleanupError.message}` : updateError.message);
    } else {
      setNotice(`Image saved for ${product.name}.`);
      await refreshProducts();
    }
    setUploadingProductId(null);
  }

  return (
    <PanelLayout title="Shop partner">
      <div className="panel-grid">
        <section className="panel-card">
          <div className="card-heading"><div><h2>Menu & availability</h2><p>Keep your store's menu up to date.</p></div></div>
          {error && <div className="inline-message error">{error}</div>}
          {notice && <div className="inline-message success">{notice}</div>}
          <div className="inventory-list">{products.map((product) => <div className="inventory-row" key={product.id}>
            {product.image_url ? <img className="inventory-image" src={product.image_url} alt="" /> : <span className="inventory-image placeholder">🍹</span>}
            <div className="inventory-product"><b>{product.name}</b><small>{product.category} · ₹{product.price}</small></div>
            <label className="image-upload-control">
              <span>{uploadingProductId === product.id ? "Uploading…" : product.image_url ? "Replace image" : "Upload image"}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif"
                disabled={uploadingProductId === product.id}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) replaceProductImage(product, file);
                }}
              />
            </label>
            <button className={`toggle ${product.is_available ? "on" : ""}`} onClick={() => toggleAvailability(product)}>{product.is_available ? "Available" : "Unavailable"}</button>
          </div>)}</div>
          {!products.length && <div className="empty-state compact">Your store has no menu items yet.</div>}
        </section>
        <form className="panel-card add-product" onSubmit={addProduct}>
          <h2>Add menu item</h2><p>Make a fresh product available to nearby customers.</p>
          <label>Product name<input required value={newProduct.name} onChange={(event) => setNewProduct({ ...newProduct, name: event.target.value })} /></label>
          <label>Category<select value={newProduct.category} onChange={(event) => setNewProduct({ ...newProduct, category: event.target.value })}>{categories.slice(1).map((item) => <option key={item}>{item}</option>)}</select></label>
          <label>Price (₹)<input type="number" min="1" required value={newProduct.price} onChange={(event) => setNewProduct({ ...newProduct, price: event.target.value })} /></label>
          <label>Description<textarea rows="3" value={newProduct.description} onChange={(event) => setNewProduct({ ...newProduct, description: event.target.value })} /></label>
          <label>Juice image<input type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={(event) => setImageFile(event.target.files?.[0] || null)} /></label>
          <small className="image-help">JPG, PNG, WebP or AVIF · max 5 MB</small>
          <button className="button orange full">Add to menu</button>
        </form>
      </div>
      <div className="panel-card order-panel"><OrdersPanelContent role="shop_partner" profile={profile} /></div>
    </PanelLayout>
  );
}

function OrdersPanelContent({ role, profile }) {
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState("");
  async function refresh() {
    let query = supabase.from("orders").select("id, status, total, created_at, stores(name)").order("created_at", { ascending: false });
    if (role === "shop_partner") query = query.eq("store_id", profile.store_id);
    const { data, error: requestError } = await query;
    if (requestError) setError(requestError.message);
    else setOrders(data || []);
  }
  useEffect(() => { refresh(); }, [role, profile.store_id]);
  async function updateStatus(orderId, status) {
    const { error: updateError } = await supabase.from("orders").update({ status }).eq("id", orderId);
    if (updateError) setError(updateError.message);
    else refresh();
  }
  return <><div className="card-heading"><div><h2>Incoming orders</h2><p>Accept and prepare customer orders for pickup.</p></div><button className="button light small" onClick={refresh}>Refresh</button></div>{error && <div className="inline-message error">{error}</div>}<OrderTable orders={orders} role="shop_partner" onUpdate={updateStatus} /></>;
}

function AdminPanel() {
  const [profiles, setProfiles] = useState([]);
  const [stores, setStores] = useState([]);
  const [error, setError] = useState("");
  const [storeName, setStoreName] = useState("");
  const [storeNeighborhood, setStoreNeighborhood] = useState("");
  const [notice, setNotice] = useState("");

  async function loadAdminData() {
    const [profileResult, storeResult] = await Promise.all([
      supabase.from("profiles").select("id, full_name, role, store_id").order("full_name"),
      supabase.from("stores").select("id, name, neighborhood").order("name"),
    ]);
    if (profileResult.error || storeResult.error) setError(profileResult.error?.message || storeResult.error?.message);
    else {
      setProfiles(profileResult.data || []);
      setStores(storeResult.data || []);
    }
  }
  useEffect(() => { loadAdminData(); }, []);

  async function setRole(accountId, role, storeId) {
    const { error: updateError } = await supabase.rpc("admin_set_profile_role", {
      target_user_id: accountId,
      new_role: role,
      target_store_id: storeId || null,
    });
    if (updateError) setError(updateError.message);
    else {
      setNotice("Account role updated.");
      loadAdminData();
    }
  }

  async function createStore(event) {
    event.preventDefault();
    const { error: insertError } = await supabase.from("stores").insert({ name: storeName, neighborhood: storeNeighborhood });
    if (insertError) setError(insertError.message);
    else {
      setStoreName("");
      setStoreNeighborhood("");
      setNotice("Store created.");
      loadAdminData();
    }
  }

  return (
    <PanelLayout title="Admin console">
      {error && <div className="inline-message error">{error}</div>}
      {notice && <div className="inline-message success">{notice}</div>}
      <div className="panel-grid">
        <section className="panel-card">
          <div className="card-heading"><div><h2>Accounts & access</h2><p>Assign customer accounts to partner workspaces.</p></div><button className="button light small" onClick={loadAdminData}>Refresh</button></div>
          <div className="table-scroll"><table><thead><tr><th>Account</th><th>Role</th><th>Store</th><th>Save</th></tr></thead><tbody>
            {profiles.map((account) => <AccountRow key={account.id} account={account} stores={stores} onSave={setRole} />)}
          </tbody></table></div>
        </section>
        <form className="panel-card add-product" onSubmit={createStore}>
          <h2>Nearby stores</h2><p>Add a juice bar to the FreshPress network.</p>
          <div className="inventory-list">{stores.map((store) => <div className="inventory-row" key={store.id}><div><b>{store.name}</b><small>{store.neighborhood || "Neighborhood not set"}</small></div></div>)}</div>
          <label>Store name<input required value={storeName} onChange={(event) => setStoreName(event.target.value)} /></label>
          <label>Neighborhood<input value={storeNeighborhood} onChange={(event) => setStoreNeighborhood(event.target.value)} /></label>
          <button className="button orange full">Add store</button>
        </form>
      </div>
      <AdminOrdersCard deliveryPartners={profiles.filter((account) => account.role === "delivery_partner")} />
    </PanelLayout>
  );
}

function AccountRow({ account, stores, onSave }) {
  const [role, setRole] = useState(account.role);
  const [storeId, setStoreId] = useState(account.store_id || "");
  const roleOptions = ["customer", "shop_partner", "delivery_partner", "admin"];
  return <tr>
    <td>{account.full_name || account.id.slice(0, 8)}<small className="table-sub">{account.id.slice(0, 8)}</small></td>
    <td><select className="status-select" value={role} onChange={(event) => setRole(event.target.value)}>{roleOptions.map((item) => <option key={item}>{item}</option>)}</select></td>
    <td><select className="status-select" value={storeId} onChange={(event) => setStoreId(event.target.value)}><option value="">No store</option>{stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select></td>
    <td><button className="button light small" onClick={() => onSave(account.id, role, storeId)}>Save</button></td>
  </tr>;
}

function DeliveryPanel() {
  return <OrdersPanel role="delivery_partner" title="Delivery partner" assignedOnly />;
}

function AppRoutes() {
  return (
    <>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/customer" element={<ProtectedRoute roles={["customer"]}><CustomerPanel /></ProtectedRoute>} />
        <Route path="/shop" element={<ProtectedRoute roles={["shop_partner"]}><ShopPanel /></ProtectedRoute>} />
        <Route path="/delivery" element={<ProtectedRoute roles={["delivery_partner"]}><DeliveryPanel /></ProtectedRoute>} />
        <Route path="/admin" element={<ProtectedRoute roles={["admin"]}><AdminPanel /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <SetupNotice />
    </>
  );
}

export default function App() {
  return <AuthProvider><AppRoutes /></AuthProvider>;
}
