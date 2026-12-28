import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowRight, BookOpen, Boxes, ChartNoAxesCombined, ChevronDown, ChevronLeft,
  ChevronRight, ClipboardList, FileText, LayoutDashboard, Menu, Package, Plus,
  Search, ShieldCheck, ShoppingCart, Store, Users, Wallet, X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

type ModuleKey = "dashboard" | "inventory" | "sales" | "purchases" | "contacts" | "day-book" | "expenses" | "accounting" | "administration";

const modules = [
  { id: "dashboard", label: "Dashboard", path: "/", icon: LayoutDashboard, group: "WORKSPACE" },
  { id: "inventory", label: "Inventory", path: "/inventory", icon: Package, group: "WORKSPACE" },
  { id: "sales", label: "Sales & POS", path: "/sales", icon: ShoppingCart, group: "WORKSPACE" },
  { id: "purchases", label: "Purchases", path: "/purchases", icon: ClipboardList, group: "WORKSPACE" },
  { id: "contacts", label: "Contacts", path: "/contacts", icon: Users, group: "WORKSPACE" },
  { id: "day-book", label: "Day Book", path: "/day-book", icon: BookOpen, group: "FINANCE" },
  { id: "expenses", label: "Expenses", path: "/expenses", icon: FileText, group: "FINANCE" },
  { id: "accounting", label: "Accounting", path: "/accounting", icon: ChartNoAxesCombined, group: "FINANCE" },
  { id: "administration", label: "Administration", path: "/administration", icon: ShieldCheck, group: "SYSTEM" },
] as const;

const descriptions: Record<ModuleKey, { title: string; subtitle: string; singular: string }> = {
  dashboard: { title: "Business overview", subtitle: "Live figures from your default branch.", singular: "record" },
  inventory: { title: "Products & inventory", subtitle: "Products, stock levels, and reorder needs.", singular: "product" },
  sales: { title: "Sales & POS", subtitle: "Sales invoices and customer balances.", singular: "sale" },
  purchases: { title: "Purchases", subtitle: "Supplier invoices and payables.", singular: "purchase" },
  contacts: { title: "Customers & suppliers", subtitle: "Contact profiles and customer credit limits.", singular: "contact" },
  "day-book": { title: "Day Book", subtitle: "Posted cash and bank journal activity.", singular: "entry" },
  expenses: { title: "Expenses", subtitle: "Expense submissions and approval status.", singular: "expense" },
  accounting: { title: "Accounting", subtitle: "Posted journals and trial balance.", singular: "journal" },
  administration: { title: "Administration", subtitle: "User access, branches, and accounting periods.", singular: "setting" },
};

const money = (value: string | number | null | undefined) => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: 2,
}).format(Number(value ?? 0));
const dateText = (value: string | Date | null | undefined) => value
  ? new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
  : "—";
const fiscalDateText = (value: string) => value.split("-").reverse().join("-");
const localDateInput = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const moneyToMinorUnits = (value: string) => {
  if (!/^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
};
const routeToModule = (path: string): ModuleKey => modules.find(module => module.path === path)?.id ?? "dashboard";
type JournalLineDraft = { accountId: string; debit: string; credit: string; description: string };
const emptyJournalLine = (): JournalLineDraft => ({ accountId: "", debit: "0.00", credit: "0.00", description: "" });
type PaymentTarget = { type: "customer" | "supplier"; id: number; invoiceNumber: string; contactName: string; dueAmount: string };
type FinalizeTarget = { type: "sale" | "purchase"; id: number; invoiceNumber: string; contactName: string };

export default function Home() {
  const [location, setLocation] = useLocation();
  const active = routeToModule(location);
  const info = descriptions[active];
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [search, setSearch] = useState("");
  const me = trpc.auth.me.useQuery();
  const signedIn = Boolean(me.data);
  const utils = trpc.useUtils();

  const summary = trpc.erp.dashboard.summary.useQuery(undefined, { enabled: signedIn });
  const inventory = trpc.erp.inventory.list.useQuery({ search: search || undefined }, { enabled: signedIn && (active === "inventory" || active === "dashboard") });
  const inventoryOptions = trpc.erp.inventory.options.useQuery(undefined, { enabled: signedIn && active === "inventory" });
  const contacts = trpc.erp.contacts.list.useQuery({ search: search || undefined }, { enabled: signedIn && active === "contacts" });
  const sales = trpc.erp.sales.list.useQuery({ search: search || undefined }, { enabled: signedIn && (active === "sales" || active === "dashboard") });
  const saleOptions = trpc.erp.sales.options.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesPaymentOptions = trpc.erp.sales.paymentOptions.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesFinalizationOptions = trpc.erp.sales.finalizationOptions.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const purchases = trpc.erp.purchases.list.useQuery({ search: search || undefined }, { enabled: signedIn && active === "purchases" });
  const purchaseOptions = trpc.erp.purchases.options.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchasePaymentOptions = trpc.erp.purchases.paymentOptions.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchaseFinalizationOptions = trpc.erp.purchases.finalizationOptions.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const expenses = trpc.erp.expenses.list.useQuery({ search: search || undefined }, { enabled: signedIn && active === "expenses" });
  const expenseOptions = trpc.erp.expenses.options.useQuery(undefined, { enabled: signedIn && active === "expenses" });
  const dayBook = trpc.erp.dayBook.list.useQuery(undefined, { enabled: signedIn && active === "day-book" });
  const accounts = trpc.erp.dayBook.accounts.useQuery(undefined, { enabled: signedIn && active === "day-book" });
  const journals = trpc.erp.accounting.journals.useQuery(undefined, { enabled: signedIn && active === "accounting" });
  const trialBalance = trpc.erp.accounting.trialBalance.useQuery(undefined, { enabled: signedIn && active === "accounting" });
  const journalPostingOptions = trpc.erp.accounting.postingOptions.useQuery(undefined, { enabled: signedIn && active === "accounting" });
  const [journalDate, setJournalDate] = useState(localDateInput);
  const [journalDescription, setJournalDescription] = useState("");
  const [journalLinesDraft, setJournalLinesDraft] = useState<JournalLineDraft[]>([emptyJournalLine(), emptyJournalLine()]);
  const [reversingJournal, setReversingJournal] = useState<{ journalId: number; journalNumber: string } | null>(null);
  const [reversalDate, setReversalDate] = useState(localDateInput);
  const [reversalDescription, setReversalDescription] = useState("");
  const [paymentTarget, setPaymentTarget] = useState<PaymentTarget | null>(null);
  const [finalizingDocument, setFinalizingDocument] = useState<FinalizeTarget | null>(null);
  const [finalizationDate, setFinalizationDate] = useState(localDateInput);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(localDateInput);
  const [paymentAccountId, setPaymentAccountId] = useState("");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [fiscalYearStart, setFiscalYearStart] = useState("");
  const [fiscalYearEnd, setFiscalYearEnd] = useState("");
  const [managedUserName, setManagedUserName] = useState("");
  const [managedUserEmail, setManagedUserEmail] = useState("");
  const [managedUserPassword, setManagedUserPassword] = useState("");
  const [managedUserRoleId, setManagedUserRoleId] = useState("");
  const [managedUserBranchId, setManagedUserBranchId] = useState("");
  const [editingUserAccess, setEditingUserAccess] = useState<{
    userId: number;
    email: string;
    roleId: string;
    branchId: string;
  } | null>(null);
  const administration = trpc.erp.administration.overview.useQuery(undefined, {
    enabled: signedIn && me.data?.role === "admin" && active === "administration",
  });
  const administrationUsers = trpc.erp.administration.users.useQuery(undefined, {
    enabled: signedIn && me.data?.role === "admin" && active === "administration",
  });

  const invalidateWorkspace = async () => {
    await Promise.all([
      utils.erp.dashboard.summary.invalidate(),
      utils.erp.inventory.list.invalidate(),
      utils.erp.contacts.list.invalidate(),
      utils.erp.sales.list.invalidate(),
      utils.erp.purchases.list.invalidate(),
      utils.erp.expenses.list.invalidate(),
    ]);
  };
  const productCreate = trpc.erp.inventory.create.useMutation({
    onSuccess: async () => { toast.success("Product added"); setCreateOpen(false); await invalidateWorkspace(); },
    onError: error => toast.error(error.message),
  });
  const contactCreate = trpc.erp.contacts.create.useMutation({
    onSuccess: async () => { toast.success("Contact added"); setCreateOpen(false); await utils.erp.contacts.list.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const saleCreate = trpc.erp.sales.createDraft.useMutation({
    onSuccess: async () => { toast.success("Sales invoice saved as a draft"); setCreateOpen(false); await utils.erp.sales.list.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const purchaseCreate = trpc.erp.purchases.createDraft.useMutation({
    onSuccess: async () => { toast.success("Purchase invoice saved as a draft"); setCreateOpen(false); await utils.erp.purchases.list.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const expenseCreate = trpc.erp.expenses.createPending.useMutation({
    onSuccess: async () => { toast.success("Expense submitted for approval"); setCreateOpen(false); await utils.erp.expenses.list.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const receiveCustomerPayment = trpc.erp.sales.receivePayment.useMutation({
    onSuccess: async result => {
      toast.success(`Customer receipt posted · ${result.dueAmount} remaining`);
      setPaymentTarget(null);
      setPaymentAmount("");
      setPaymentReference("");
      await Promise.all([
        utils.erp.sales.list.invalidate(),
        utils.erp.accounting.journals.invalidate(),
        utils.erp.accounting.trialBalance.invalidate(),
        utils.erp.dayBook.list.invalidate(),
        utils.erp.dashboard.summary.invalidate(),
      ]);
    },
  });
  const paySupplier = trpc.erp.purchases.paySupplier.useMutation({
    onSuccess: async result => {
      toast.success(`Supplier payment posted · ${result.dueAmount} remaining`);
      setPaymentTarget(null);
      setPaymentAmount("");
      setPaymentReference("");
      await Promise.all([
        utils.erp.purchases.list.invalidate(),
        utils.erp.accounting.journals.invalidate(),
        utils.erp.accounting.trialBalance.invalidate(),
        utils.erp.dayBook.list.invalidate(),
        utils.erp.dashboard.summary.invalidate(),
      ]);
    },
  });
  const invalidateFinalizedDocument = async () => {
    await Promise.all([
      utils.erp.sales.list.invalidate(),
      utils.erp.purchases.list.invalidate(),
      utils.erp.inventory.list.invalidate(),
      utils.erp.accounting.journals.invalidate(),
      utils.erp.accounting.trialBalance.invalidate(),
      utils.erp.dayBook.list.invalidate(),
      utils.erp.dashboard.summary.invalidate(),
    ]);
  };
  const saleFinalize = trpc.erp.sales.finalize.useMutation({
    onSuccess: async result => {
      toast.success(`Sales invoice finalized · ${result.journalNumber}`);
      setFinalizingDocument(null);
      await invalidateFinalizedDocument();
    },
  });
  const purchaseFinalize = trpc.erp.purchases.finalize.useMutation({
    onSuccess: async result => {
      toast.success(`Purchase invoice finalized · ${result.journalNumber}`);
      setFinalizingDocument(null);
      await invalidateFinalizedDocument();
    },
  });
  const journalPost = trpc.erp.accounting.postJournal.useMutation({
    onSuccess: async result => {
      toast.success(`Journal ${result.journalNumber} posted`);
      setJournalDescription("");
      setJournalLinesDraft([emptyJournalLine(), emptyJournalLine()]);
      await Promise.all([
        utils.erp.accounting.journals.invalidate(),
        utils.erp.accounting.trialBalance.invalidate(),
        utils.erp.dayBook.list.invalidate(),
      ]);
    },
  });
  const journalReverse = trpc.erp.accounting.reverseJournal.useMutation({
    onSuccess: async result => {
      toast.success(`Reversal ${result.journalNumber} posted`);
      setReversingJournal(null);
      setReversalDescription("");
      await Promise.all([
        utils.erp.accounting.journals.invalidate(),
        utils.erp.accounting.trialBalance.invalidate(),
        utils.erp.dayBook.list.invalidate(),
      ]);
    },
  });
  const fiscalYearCreate = trpc.erp.administration.createFiscalYear.useMutation({
    onSuccess: async result => {
      toast.success(`${result.yearName} opened with ${result.periodsCreated} monthly accounting periods`);
      setFiscalYearStart("");
      setFiscalYearEnd("");
      await Promise.all([
        utils.erp.administration.overview.invalidate(),
        utils.erp.sales.finalizationOptions.invalidate(),
        utils.erp.purchases.finalizationOptions.invalidate(),
        utils.erp.accounting.postingOptions.invalidate(),
      ]);
    },
    onError: error => toast.error(error.message),
  });
  const managedUserCreate = trpc.erp.administration.createUser.useMutation({
    onSuccess: async result => {
      if (result.emailSent) toast.success(`User account created and verification email sent to ${result.email}`);
      else toast.warning(`User account created for ${result.email}, but the verification email was not sent. Check SMTP configuration and resend it below.`);
      setManagedUserName("");
      setManagedUserEmail("");
      setManagedUserPassword("");
      await Promise.all([
        utils.erp.administration.overview.invalidate(),
        utils.erp.administration.users.invalidate(),
      ]);
    },
    onError: error => toast.error(error.message),
  });
  const managedUserVerificationResend = trpc.erp.administration.resendUserVerification.useMutation({
    onSuccess: async result => {
      if (result.sent) toast.success("Verification email sent");
      else toast.error("Verification email was not sent. Check SMTP configuration or wait before retrying.");
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const managedUserAccessUpdate = trpc.erp.administration.updateUserAccess.useMutation({
    onSuccess: async () => {
      toast.success("User role and branch access updated");
      setEditingUserAccess(null);
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const managedUserStatusUpdate = trpc.erp.administration.setUserActive.useMutation({
    onSuccess: async result => {
      toast.success(result.changed ? "User account status updated" : "User account status was already current");
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  useEffect(() => { setMobileNav(false); setSearch(""); }, [location]);
  useEffect(() => {
    if (!administration.data) return;
    setManagedUserRoleId(current => current || String(administration.data.roles.find(role => role.status && !role.deletedAt)?.roleId ?? ""));
    setManagedUserBranchId(current => current || String(administration.data.branches.find(branch => branch.status && branch.isDefault)?.id
      ?? administration.data.branches.find(branch => branch.status)?.id
      ?? ""));
  }, [administration.data]);
  const lowStock = useMemo(
    () => (inventory.data ?? []).filter(product => Number(product.quantityOnHand) <= Number(product.minimumStock)).slice(0, 5),
    [inventory.data],
  );
  const journalTotals = useMemo(() => journalLinesDraft.reduce((totals, line) => {
    const debit = moneyToMinorUnits(line.debit);
    const credit = moneyToMinorUnits(line.credit);
    if (debit === null || credit === null) return { ...totals, valid: false };
    const validLine = (debit > 0n) !== (credit > 0n);
    return {
      debit: totals.debit + debit,
      credit: totals.credit + credit,
      valid: totals.valid && validLine,
    };
  }, { debit: 0n, credit: 0n, valid: true }), [journalLinesDraft]);
  const journalBalances = journalTotals.valid && journalTotals.debit > 0n && journalTotals.debit === journalTotals.credit;
  const journalDateInOpenPeriod = journalPostingOptions.data?.periods.some(period =>
    period.startDate <= journalDate && period.endDate >= journalDate,
  ) ?? false;
  const canPostJournal = journalPostingOptions.data !== undefined
    && journalPostingOptions.data.accounts.length > 1
    && journalPostingOptions.data.periods.length > 0
    && journalDateInOpenPeriod
    && journalBalances
    && journalLinesDraft.every(line => line.accountId !== "");
  const canCreate = ["inventory", "sales", "purchases", "contacts", "expenses"].includes(active);
  const anyLoading = active === "inventory" ? inventory.isLoading
    : active === "sales" ? sales.isLoading
      : active === "purchases" ? purchases.isLoading
        : active === "contacts" ? contacts.isLoading
          : active === "expenses" ? expenses.isLoading
            : active === "day-book" ? dayBook.isLoading
              : active === "accounting" ? journals.isLoading || trialBalance.isLoading
                : active === "administration" ? administration.isLoading || administrationUsers.isLoading
                  : summary.isLoading;
  const currentError = active === "inventory" ? inventory.error
    : active === "sales" ? sales.error
      : active === "purchases" ? purchases.error
        : active === "contacts" ? contacts.error
          : active === "expenses" ? expenses.error
            : active === "day-book" ? dayBook.error
              : active === "accounting" ? journals.error ?? trialBalance.error
                : active === "administration" ? administration.error ?? administrationUsers.error
                  : summary.error;

  const submitJournal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    journalPost.mutate({
      journalDate,
      description: journalDescription.trim(),
      lines: journalLinesDraft.map(line => ({
        accountId: Number(line.accountId),
        debit: line.debit,
        credit: line.credit,
        description: line.description.trim() || undefined,
      })),
    });
  };
  const submitReversal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!reversingJournal) return;
    journalReverse.mutate({
      journalId: reversingJournal.journalId,
      journalDate: reversalDate,
      description: reversalDescription.trim(),
    });
  };
  const activePaymentOptions = paymentTarget?.type === "customer" ? salesPaymentOptions.data : purchasePaymentOptions.data;
  const paymentPending = receiveCustomerPayment.isPending || paySupplier.isPending;
  const paymentAmountCents = moneyToMinorUnits(paymentAmount);
  const paymentDueCents = paymentTarget ? moneyToMinorUnits(paymentTarget.dueAmount) : null;
  const paymentAmountValid = paymentAmountCents !== null
    && paymentAmountCents > 0n
    && paymentDueCents !== null
    && paymentAmountCents <= paymentDueCents;
  const submitPayment = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!paymentTarget || !paymentAccountId || !paymentMethodId || !paymentAmountValid) return;
    const values = {
      amount: paymentAmount,
      paymentDate,
      financialAccountId: Number(paymentAccountId),
      paymentMethodId: Number(paymentMethodId),
      referenceNumber: paymentReference.trim() || undefined,
    };
    if (paymentTarget.type === "customer") {
      receiveCustomerPayment.mutate({ ...values, saleId: paymentTarget.id });
    } else {
      paySupplier.mutate({ ...values, purchaseId: paymentTarget.id });
    }
  };
  const activeFinalizationOptions = finalizingDocument?.type === "sale"
    ? salesFinalizationOptions.data
    : purchaseFinalizationOptions.data;
  const finalizationPending = saleFinalize.isPending || purchaseFinalize.isPending;
  const finalizationDateValid = activeFinalizationOptions?.periods.some(period =>
    period.startDate <= finalizationDate && period.endDate >= finalizationDate,
  ) ?? false;
  const finalizationError = finalizingDocument?.type === "sale" ? saleFinalize.error : purchaseFinalize.error;
  const submitFinalization = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!finalizingDocument || !finalizationDateValid) return;
    if (finalizingDocument.type === "sale") {
      saleFinalize.mutate({ saleId: finalizingDocument.id, saleDate: finalizationDate });
    } else {
      purchaseFinalize.mutate({ purchaseId: finalizingDocument.id, purchaseDate: finalizationDate });
    }
  };
  const submitFiscalYear = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    fiscalYearCreate.mutate({ startDate: fiscalYearStart, endDate: fiscalYearEnd });
  };
  const submitManagedUser = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!managedUserRoleId || !managedUserBranchId) return;
    managedUserCreate.mutate({
      name: managedUserName.trim(),
      email: managedUserEmail.trim(),
      password: managedUserPassword,
      roleId: Number(managedUserRoleId),
      branchId: Number(managedUserBranchId),
    });
  };
  const submitUserAccess = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingUserAccess?.roleId || !editingUserAccess.branchId) return;
    managedUserAccessUpdate.mutate({
      userId: editingUserAccess.userId,
      roleId: Number(editingUserAccess.roleId),
      branchId: Number(editingUserAccess.branchId),
    });
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (active === "inventory") {
      productCreate.mutate({
        sku: String(data.get("sku") ?? ""),
        productName: String(data.get("productName") ?? ""),
        categoryId: Number(data.get("categoryId")),
        unitId: Number(data.get("unitId")),
        barcode: String(data.get("barcode") ?? "") || undefined,
        description: String(data.get("description") ?? "") || undefined,
        purchasePrice: Number(data.get("purchasePrice")),
        sellingPrice: Number(data.get("sellingPrice")),
        minimumStock: Number(data.get("minimumStock") || 0),
      });
    } else if (active === "contacts") {
      contactCreate.mutate({
        contactType: String(data.get("contactType")) as "CUSTOMER" | "SUPPLIER" | "BOTH",
        contactName: String(data.get("contactName") ?? ""),
        companyName: String(data.get("companyName") ?? "") || undefined,
        phone: String(data.get("phone") ?? "") || undefined,
        email: String(data.get("email") ?? ""),
        taxNumber: String(data.get("taxNumber") ?? "") || undefined,
        creditLimit: Number(data.get("creditLimit") || 0),
      });
    } else if (active === "sales") {
      saleCreate.mutate({
        customerId: Number(data.get("customerId")) || undefined,
        lines: [{ productId: Number(data.get("productId")), quantity: Number(data.get("quantity")) }],
      });
    } else if (active === "purchases") {
      purchaseCreate.mutate({
        supplierId: Number(data.get("supplierId")),
        lines: [{ productId: Number(data.get("productId")), quantity: Number(data.get("quantity")) }],
      });
    } else if (active === "expenses") {
      expenseCreate.mutate({
        categoryId: Number(data.get("categoryId")),
        expenseDate: String(data.get("expenseDate")),
        description: String(data.get("description") ?? ""),
        totalAmount: Number(data.get("totalAmount")),
      });
    }
  };

  return (
    <div className="app-shell">
      <button className={`mobile-scrim ${mobileNav ? "show" : ""}`} aria-label="Close navigation" onClick={() => setMobileNav(false)} />
      <aside className={`sidebar ${collapsed ? "is-collapsed" : ""} ${mobileNav ? "mobile-open" : ""}`}>
        <div className="brand-row">
          <button className="brand" onClick={() => setLocation("/")} aria-label="SIMS dashboard home">
            <span className="brand-mark"><i /><i /><i /></span>
            {!collapsed && <span className="brand-words"><b>SIMS</b><small>Sales &amp; Inventory</small></span>}
          </button>
          <button className="collapse-button" onClick={() => setCollapsed(value => !value)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
        </div>
        <div className="workspace-switcher">
          <span className="workspace-store"><Store size={16} /></span>
          {!collapsed && <><span className="workspace-copy"><b>SIMS</b><small>Default branch</small></span><ChevronDown size={14} /></>}
        </div>
        <nav className="module-nav" aria-label="Main navigation">
          {["WORKSPACE", "FINANCE", "SYSTEM"].map(group => <div className="nav-group" key={group}>
            {!collapsed && <div className="nav-heading">{group}</div>}
            {modules.filter(item => item.group === group).map(item => {
              const Icon = item.icon;
              return <Link href={item.path} key={item.id} className={`nav-item ${active === item.id ? "active" : ""}`} title={collapsed ? item.label : undefined}>
                <Icon size={17} strokeWidth={1.8} />{!collapsed && <span>{item.label}</span>}
              </Link>;
            })}
          </div>)}
        </nav>
        <div className="sidebar-foot"><span className="online-dot" />{!collapsed && <span>{me.isLoading ? "Checking session…" : signedIn ? "Database connected" : "Sign-in required"}</span>}</div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <button className="mobile-menu icon-button" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={19} /></button>
          <div className="breadcrumbs"><span>SIMS</span><ChevronRight size={15} /><b>{info.title}</b></div>
          <div className="top-actions">
            <label className="global-search"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search this module…" aria-label="Search current module" /></label>
            <button className="profile-button" onClick={() => signedIn ? toast.message(me.data?.email || me.data?.name || "Signed in") : setLocation("/login")}>
              <span className="profile-label"><b>{me.data?.name || "Sign in"}</b><small>{me.data?.email || "Authentication required"}</small></span>
            </button>
          </div>
        </header>

        <main className="main-content">
          <div className="page-heading subpage-heading">
            <div><div className="eyebrow">SIMS&nbsp; / &nbsp;{active.toUpperCase()}</div><h1>{info.title}</h1><p>{info.subtitle}</p></div>
            {canCreate && <button className="button button-primary" onClick={() => setCreateOpen(true)}><Plus size={17} />Add {info.singular}</button>}
          </div>
          {!signedIn && <div className="panel notice-panel" role="status">
            <b>Sign in to load live ERP data</b>
            <p>These module screens read from your database and require an authenticated account.</p>
            <button className="button button-primary" onClick={() => setLocation("/login")}>Sign in <ArrowRight size={15} /></button>
          </div>}
          {signedIn && currentError && <div className="panel notice-panel error-panel" role="alert">
            <b>Could not load {info.title.toLowerCase()}</b><p>{currentError.message}</p>
          </div>}
          {signedIn && anyLoading && <div className="panel table-empty" role="status">Loading live {info.title.toLowerCase()}…</div>}
          {signedIn && !anyLoading && !currentError && active === "dashboard" && (
            <Dashboard summary={summary.data} sales={sales.data ?? []} lowStock={lowStock} onView={setLocation} />
          )}
          {signedIn && !anyLoading && !currentError && active === "inventory" && (
            <section className="panel module-panel">
              <PanelTitle title="Product catalog" subtitle={`${inventory.data?.length ?? 0} products · stock for the default branch`} />
              <DataTable headers={["SKU", "PRODUCT", "CATEGORY", "ON HAND", "MINIMUM", "SELLING PRICE"]} empty="No products found. Add your first product.">
                {(inventory.data ?? []).map(row => <tr key={row.productId}>
                  <td className="strong-cell">{row.sku}</td><td><b>{row.productName}</b><small className="record-detail">{row.unitSymbol}{row.barcode ? ` · ${row.barcode}` : ""}</small></td>
                  <td>{row.categoryName}</td><td>{row.quantityOnHand} {Number(row.quantityOnHand) <= Number(row.minimumStock) && <StatusBadge status="Reorder" />}</td>
                  <td>{row.minimumStock}</td><td>{money(row.sellingPrice)}</td>
                </tr>)}
              </DataTable>
            </section>
          )}
          {signedIn && !anyLoading && !currentError && active === "contacts" && (
            <section className="panel module-panel">
              <PanelTitle title="Contacts" subtitle={`${contacts.data?.length ?? 0} customers and suppliers`} />
              <DataTable headers={["CODE", "NAME", "TYPE", "PHONE", "EMAIL", "CREDIT LIMIT"]} empty="No contacts found. Add a customer or supplier.">
                {(contacts.data ?? []).map(row => <tr key={row.contactId}>
                  <td className="strong-cell">{row.contactCode}</td><td><b>{row.contactName}</b>{row.companyName && <small className="record-detail">{row.companyName}</small>}</td>
                  <td><StatusBadge status={row.contactType} /></td><td>{row.phone || "—"}</td><td>{row.email || "—"}</td><td>{row.creditLimit == null ? "—" : money(row.creditLimit)}</td>
                </tr>)}
              </DataTable>
            </section>
          )}
          {signedIn && !anyLoading && !currentError && active === "sales" && (
            <section className="panel module-panel">
              <PanelTitle title="Sales invoices" subtitle="New invoices are saved as drafts and do not change stock or accounting balances." />
              {salesPaymentOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot receive payments.</p>}
              {salesPaymentOptions.isError && salesPaymentOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Payment options unavailable: {salesPaymentOptions.error.message}</p>}
              {salesFinalizationOptions.isLoading && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Loading finalization options…</p>}
              {salesFinalizationOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot finalize sales.</p>}
              {salesFinalizationOptions.isError && salesFinalizationOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Finalization options unavailable: {salesFinalizationOptions.error.message}</p>}
              {salesFinalizationOptions.data?.periods.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Open a fiscal year and accounting period before finalizing sales invoices.</p>}
              <DataTable headers={["INVOICE", "CUSTOMER", "DATE", "TOTAL", "PAID", "DUE", "STATUS", "ACTIONS"]} empty="No sales invoices found.">
                {(sales.data ?? []).map(row => <tr key={row.saleId}>
                  <td className="strong-cell">{row.invoiceNumber}</td><td>{row.customerName || "Walk-in customer"}</td><td>{dateText(row.saleDate)}</td>
                  <td>{money(row.grandTotal)}</td><td>{money(row.paidAmount)}</td><td>{money(row.dueAmount)}</td><td><StatusBadge status={row.saleStatus} /></td>
                  <td><div className="flex flex-wrap gap-2">
                    {row.saleStatus === "DRAFT" && salesFinalizationOptions.data?.periods.length
                      ? <button type="button" className="button button-primary" onClick={() => {
                        setFinalizationDate(localDateInput());
                        setFinalizingDocument({ type: "sale", id: row.saleId, invoiceNumber: row.invoiceNumber, contactName: row.customerName || "Walk-in customer" });
                        saleFinalize.reset();
                        purchaseFinalize.reset();
                      }}>Finalize</button>
                      : null}
                    {row.saleStatus === "FINALIZED" && Number(row.dueAmount) > 0 && salesPaymentOptions.data
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setPaymentTarget({ type: "customer", id: row.saleId, invoiceNumber: row.invoiceNumber, contactName: row.customerName || "Customer", dueAmount: row.dueAmount });
                        setPaymentAmount(row.dueAmount);
                        setPaymentDate(localDateInput());
                        setPaymentAccountId(String(salesPaymentOptions.data.accounts[0]?.accountId ?? ""));
                        setPaymentMethodId(String(salesPaymentOptions.data.methods[0]?.paymentMethodId ?? ""));
                        setPaymentReference("");
                        receiveCustomerPayment.reset();
                        paySupplier.reset();
                      }}>Receive</button>
                      : null}
                    {row.saleStatus === "DRAFT" && !salesFinalizationOptions.data?.periods.length ? "—" : null}
                    {row.saleStatus !== "DRAFT" && !(row.saleStatus === "FINALIZED" && Number(row.dueAmount) > 0 && salesPaymentOptions.data) ? "—" : null}
                  </div></td>
                </tr>)}
              </DataTable>
            </section>
          )}
          {signedIn && !anyLoading && !currentError && active === "purchases" && (
            <section className="panel module-panel">
              <PanelTitle title="Purchase invoices" subtitle="Draft invoices are recorded without updating stock or payables." />
              {purchasePaymentOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot make supplier payments.</p>}
              {purchasePaymentOptions.isError && purchasePaymentOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Payment options unavailable: {purchasePaymentOptions.error.message}</p>}
              {purchaseFinalizationOptions.isLoading && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Loading finalization options…</p>}
              {purchaseFinalizationOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot finalize purchases.</p>}
              {purchaseFinalizationOptions.isError && purchaseFinalizationOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Finalization options unavailable: {purchaseFinalizationOptions.error.message}</p>}
              {purchaseFinalizationOptions.data?.periods.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Open a fiscal year and accounting period before finalizing purchase invoices.</p>}
              <DataTable headers={["INVOICE", "SUPPLIER", "DATE", "TOTAL", "PAID", "DUE", "STATUS", "ACTIONS"]} empty="No purchase invoices found.">
                {(purchases.data ?? []).map(row => <tr key={row.purchaseId}>
                  <td className="strong-cell">{row.invoiceNumber}</td><td>{row.supplierName}</td><td>{dateText(row.purchaseDate)}</td>
                  <td>{money(row.grandTotal)}</td><td>{money(row.paidAmount)}</td><td>{money(row.dueAmount)}</td><td><StatusBadge status={row.purchaseStatus} /></td>
                  <td><div className="flex flex-wrap gap-2">
                    {row.purchaseStatus === "DRAFT" && purchaseFinalizationOptions.data?.periods.length
                      ? <button type="button" className="button button-primary" onClick={() => {
                        setFinalizationDate(localDateInput());
                        setFinalizingDocument({ type: "purchase", id: row.purchaseId, invoiceNumber: row.invoiceNumber, contactName: row.supplierName });
                        saleFinalize.reset();
                        purchaseFinalize.reset();
                      }}>Finalize</button>
                      : null}
                    {row.purchaseStatus === "FINALIZED" && Number(row.dueAmount) > 0 && purchasePaymentOptions.data
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setPaymentTarget({ type: "supplier", id: row.purchaseId, invoiceNumber: row.invoiceNumber, contactName: row.supplierName, dueAmount: row.dueAmount });
                        setPaymentAmount(row.dueAmount);
                        setPaymentDate(localDateInput());
                        setPaymentAccountId(String(purchasePaymentOptions.data.accounts[0]?.accountId ?? ""));
                        setPaymentMethodId(String(purchasePaymentOptions.data.methods[0]?.paymentMethodId ?? ""));
                        setPaymentReference("");
                        receiveCustomerPayment.reset();
                        paySupplier.reset();
                      }}>Pay supplier</button>
                      : null}
                    {row.purchaseStatus === "DRAFT" && !purchaseFinalizationOptions.data?.periods.length ? "—" : null}
                    {row.purchaseStatus !== "DRAFT" && !(row.purchaseStatus === "FINALIZED" && Number(row.dueAmount) > 0 && purchasePaymentOptions.data) ? "—" : null}
                  </div></td>
                </tr>)}
              </DataTable>
            </section>
          )}
          {signedIn && !anyLoading && !currentError && active === "expenses" && (
            <section className="panel module-panel">
              <PanelTitle title="Expenses" subtitle="Submissions remain pending until an accounting approval/posting workflow is configured." />
              <DataTable headers={["REFERENCE", "DATE", "CATEGORY", "DESCRIPTION", "AMOUNT", "APPROVAL"]} empty="No expenses found.">
                {(expenses.data ?? []).map(row => <tr key={row.expenseId}>
                  <td className="strong-cell">{row.expenseNumber}</td><td>{dateText(row.expenseDate)}</td><td>{row.categoryName}</td>
                  <td>{row.description}</td><td>{money(row.totalAmount)}</td><td><StatusBadge status={row.approvalStatus} /></td>
                </tr>)}
              </DataTable>
            </section>
          )}
          {signedIn && !anyLoading && !currentError && active === "day-book" && (
            <section className="panel module-panel">
              <PanelTitle title="Posted financial activity" subtitle={`Financial accounts: ${(accounts.data ?? []).map(account => `${account.name} (${money(account.balance)})`).join(" · ") || "none configured"}`} />
              <DataTable headers={["DATE", "REFERENCE", "SOURCE", "ACCOUNT", "DEBIT", "CREDIT"]} empty="No posted day-book transactions found.">
                {(dayBook.data ?? []).map((row, index) => <tr key={`${row.journalId}-${row.financialAccountId}-${index}`}>
                  <td>{dateText(row.transactionDate)}</td><td className="strong-cell">{row.referenceNumber}</td><td>{row.sourceType || row.description || "Journal"}</td>
                  <td>{row.accountName}</td><td>{money(row.debit)}</td><td>{money(row.credit)}</td>
                </tr>)}
              </DataTable>
            </section>
          )}
          {signedIn && !anyLoading && !currentError && active === "accounting" && (
            <>
              {journalPostingOptions.isLoading && <div className="panel table-empty" role="status">Loading journal posting options…</div>}
              {journalPostingOptions.error?.data?.code === "FORBIDDEN" && (
                <div className="panel border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900" role="status">
                  <b>Journal posting permission required</b>
                  <p>Your account can view accounting records but does not have permission to post journals.</p>
                </div>
              )}
              {journalPostingOptions.isError && journalPostingOptions.error?.data?.code !== "FORBIDDEN" && (
                <div className="panel border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
                  <b>Could not load journal posting options</b><p>{journalPostingOptions.error.message}</p>
                </div>
              )}
              {journalPostingOptions.data && (
                <section className="panel module-panel" aria-labelledby="manual-journal-title">
                  <PanelTitle title="Post a manual journal" subtitle="Debits must equal credits. A posted journal can only be corrected by reversal." />
                  {journalPostingOptions.data.periods.length === 0
                    ? <div className="table-empty"><b>No open accounting period</b><small>Open a fiscal year and accounting period before posting journals.</small></div>
                    : journalPostingOptions.data.accounts.length < 2
                      ? <div className="table-empty"><b>Not enough active accounts</b><small>At least two active chart-of-account entries are required.</small></div>
                      : <form className="record-form" onSubmit={submitJournal}>
                        <div className="form-two">
                          <label>Journal date<input type="date" value={journalDate} onChange={event => setJournalDate(event.target.value)} required /></label>
                          <label>Description<input value={journalDescription} onChange={event => setJournalDescription(event.target.value)} maxLength={255} required /></label>
                        </div>
                        {!journalDateInOpenPeriod && <p className="text-sm text-amber-700" role="status">Choose a date in one of the open periods: {journalPostingOptions.data.periods.map(period => `${period.yearName} ${period.periodName} (${period.startDate} – ${period.endDate})`).join("; ")}.</p>}
                        <div className="space-y-3">
                          {journalLinesDraft.map((line, index) => (
                            <fieldset key={index} className="rounded-lg border border-slate-200 p-3">
                              <legend className="px-1 text-xs font-semibold text-slate-600">Line {index + 1}</legend>
                              <div className="grid gap-3 md:grid-cols-2">
                                <label>Account<select value={line.accountId} onChange={event => setJournalLinesDraft(lines => lines.map((item, lineIndex) => lineIndex === index ? { ...item, accountId: event.target.value } : item))} required>
                                  <option value="">Select an account</option>
                                  {journalPostingOptions.data.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountCode} · {account.accountName}</option>)}
                                </select></label>
                                <label>Line description<input value={line.description} onChange={event => setJournalLinesDraft(lines => lines.map((item, lineIndex) => lineIndex === index ? { ...item, description: event.target.value } : item))} maxLength={255} /></label>
                                <label>Debit<input inputMode="decimal" value={line.debit} onChange={event => setJournalLinesDraft(lines => lines.map((item, lineIndex) => lineIndex === index ? { ...item, debit: event.target.value } : item))} pattern="(?:0|[1-9][0-9]{0,12})(?:\\.[0-9]{1,2})?" required /></label>
                                <label>Credit<input inputMode="decimal" value={line.credit} onChange={event => setJournalLinesDraft(lines => lines.map((item, lineIndex) => lineIndex === index ? { ...item, credit: event.target.value } : item))} pattern="(?:0|[1-9][0-9]{0,12})(?:\\.[0-9]{1,2})?" required /></label>
                              </div>
                              {journalLinesDraft.length > 2 && <button type="button" className="text-sm text-red-700 underline" onClick={() => setJournalLinesDraft(lines => lines.filter((_, lineIndex) => lineIndex !== index))}>Remove line {index + 1}</button>}
                            </fieldset>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <button type="button" className="button button-secondary" onClick={() => setJournalLinesDraft(lines => [...lines, emptyJournalLine()])} disabled={journalLinesDraft.length >= 100}><Plus size={15} />Add line</button>
                          <div className="text-right text-sm" aria-live="polite">
                            <div>Debits: {String(journalTotals.debit / 100n)}.{String(journalTotals.debit % 100n).padStart(2, "0")}</div>
                            <div>Credits: {String(journalTotals.credit / 100n)}.{String(journalTotals.credit % 100n).padStart(2, "0")}</div>
                            <b className={journalBalances ? "text-emerald-700" : "text-red-700"}>{journalBalances ? "Balanced" : "Not balanced"}</b>
                          </div>
                        </div>
                        {journalPost.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{journalPost.error.message}</p>}
                        <button type="submit" className="button button-primary w-full sm:w-auto" disabled={!canPostJournal || journalPost.isPending}>
                          {journalPost.isPending ? "Posting journal…" : "Post journal"}<ArrowRight size={15} />
                        </button>
                      </form>}
                </section>
              )}
              <div className="accounting-workspace">
                <section className="panel module-panel"><PanelTitle title="Trial balance" subtitle="Posted journals only" />
                  <DataTable headers={["CODE", "ACCOUNT", "DEBIT", "CREDIT"]} empty="No chart of accounts found.">
                    {(trialBalance.data ?? []).map(row => <tr key={row.accountId}><td className="strong-cell">{row.accountCode}</td><td>{row.accountName}</td><td>{money(row.debit)}</td><td>{money(row.credit)}</td></tr>)}
                  </DataTable>
                </section>
                <section className="panel module-panel"><PanelTitle title="Journal entries" subtitle={`${journals.data?.length ?? 0} entries`} />
                  <DataTable headers={["DATE", "JOURNAL", "SOURCE", "DESCRIPTION", "DEBIT", "CREDIT", "STATUS", "ACTION"]} empty="No journals found.">
                    {(journals.data ?? []).map(row => <tr key={row.journalId}>
                      <td>{dateText(row.journalDate)}</td><td className="strong-cell">{row.journalNumber}</td><td>{row.sourceType || "Manual"}</td><td>{row.description || "—"}</td>
                      <td>{money(row.debitTotal)}</td><td>{money(row.creditTotal)}</td><td><StatusBadge status={row.postingStatus} /></td>
                      <td>{row.postingStatus === "POSTED" && journalPostingOptions.data
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setReversalDate(localDateInput());
                          setReversalDescription("");
                          setReversingJournal({ journalId: row.journalId, journalNumber: row.journalNumber });
                        }}>Reverse</button>
                        : "—"}</td>
                    </tr>)}
                  </DataTable>
                </section>
              </div>
              {reversingJournal && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !journalReverse.isPending) setReversingJournal(null); }}>
                <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="reverse-journal-title">
                  <div className="modal-header"><div><div className="eyebrow">REVERSAL JOURNAL</div><h2 id="reverse-journal-title">Reverse {reversingJournal.journalNumber}</h2><p>The original remains in history; a new journal will post the exact opposite entries.</p></div>
                    <button className="icon-button" onClick={() => setReversingJournal(null)} aria-label="Close reversal dialog" disabled={journalReverse.isPending}><X size={18} /></button>
                  </div>
                  <form className="record-form" onSubmit={submitReversal}>
                    <label>Reversal date<input type="date" value={reversalDate} onChange={event => setReversalDate(event.target.value)} required /></label>
                    <label>Reason<input value={reversalDescription} onChange={event => setReversalDescription(event.target.value)} maxLength={255} required /></label>
                    {journalReverse.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{journalReverse.error.message}</p>}
                    <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setReversingJournal(null)} disabled={journalReverse.isPending}>Cancel</button>
                      <button type="submit" className="button button-primary" disabled={journalReverse.isPending}>{journalReverse.isPending ? "Posting reversal…" : "Post reversal"}</button></div>
                  </form>
                </section>
              </div>}
            </>
          )}
          {signedIn && !anyLoading && !currentError && active === "administration" && (
            <section className="panel module-panel">
              {me.data?.role !== "admin"
                ? <div className="table-empty"><b>Administrator access required</b><small>Your account does not have permission to view system configuration.</small></div>
                : <>
                  <PanelTitle title="Fiscal years" subtitle="Open monthly accounting periods for posting financial transactions." />
                  <DataTable headers={["FISCAL YEAR", "START DATE", "END DATE", "STATUS"]} empty="No fiscal years configured.">
                    {(administration.data?.fiscalYears ?? []).map(year => <tr key={year.fiscalYearId}>
                      <td className="strong-cell">{year.yearName}</td>
                      <td>{fiscalDateText(year.startDate)}</td>
                      <td>{fiscalDateText(year.endDate)}</td>
                      <td><StatusBadge status={year.status} /></td>
                    </tr>)}
                  </DataTable>
                  <form className="record-form p-5" onSubmit={submitFiscalYear}>
                    <p className="text-sm text-slate-600">Opening a fiscal year creates one open accounting period per calendar month; the first and last periods follow the dates you enter.</p>
                    <div className="form-two">
                      <label>Fiscal year start<input type="date" value={fiscalYearStart} onChange={event => setFiscalYearStart(event.target.value)} required /></label>
                      <label>Fiscal year end<input type="date" value={fiscalYearEnd} onChange={event => setFiscalYearEnd(event.target.value)} required /></label>
                    </div>
                    {fiscalYearCreate.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{fiscalYearCreate.error.message}</p>}
                    <button type="submit" className="button button-primary w-full sm:w-auto" disabled={fiscalYearCreate.isPending}>
                      {fiscalYearCreate.isPending ? "Opening fiscal year…" : "Open fiscal year"}<ArrowRight size={15} />
                    </button>
                  </form>
                  <PanelTitle title="Branches" subtitle={`Signed in as ${administration.data?.user.name || administration.data?.user.email || "administrator"}`} />
                  <DataTable headers={["CODE", "BRANCH", "STATUS", "DEFAULT"]} empty="No branches configured.">
                    {(administration.data?.branches ?? []).map(row => <tr key={row.id}><td className="strong-cell">{row.code}</td><td>{row.name}</td><td><StatusBadge status={row.status ? "Active" : "Inactive"} /></td><td>{row.isDefault ? "Yes" : "No"}</td></tr>)}
                  </DataTable>
                  <PanelTitle title="Access roles" subtitle="Configured role names" />
                  <div className="role-list">{(administration.data?.roles ?? []).map(role => <span className="status-badge" key={role.roleId}>{role.roleName}</span>)}</div>
                  <PanelTitle title="Users and access" subtitle="Public registration is disabled. New accounts are created by an administrator." />
                  <form className="record-form p-5" onSubmit={submitManagedUser}>
                    <p className="text-sm text-slate-600">New accounts must verify their email before signing in. Share the initial password through a secure channel. Passwords and verification links are never written to audit logs.</p>
                    <label>Full name<input value={managedUserName} onChange={event => setManagedUserName(event.target.value)} maxLength={200} required /></label>
                    <label>Email address<input type="email" autoComplete="off" value={managedUserEmail} onChange={event => setManagedUserEmail(event.target.value)} maxLength={320} required /></label>
                    <label>Initial password<input type="password" autoComplete="new-password" value={managedUserPassword} onChange={event => setManagedUserPassword(event.target.value)} minLength={12} maxLength={256} required /></label>
                    <div className="form-two">
                      <label>SIMS role<select value={managedUserRoleId} onChange={event => setManagedUserRoleId(event.target.value)} required>
                        <option value="" disabled>Choose a role</option>
                        {(administration.data?.roles ?? []).filter(role => role.status && !role.deletedAt).map(role => <option value={role.roleId} key={role.roleId}>{role.roleName}</option>)}
                      </select></label>
                      <label>Branch<select value={managedUserBranchId} onChange={event => setManagedUserBranchId(event.target.value)} required>
                        <option value="" disabled>Choose a branch</option>
                        {(administration.data?.branches ?? []).filter(branch => branch.status).map(branch => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
                      </select></label>
                    </div>
                    <button type="submit" className="button button-primary w-full sm:w-auto" disabled={managedUserCreate.isPending || !managedUserRoleId || !managedUserBranchId}>
                      {managedUserCreate.isPending ? "Creating account…" : "Create user account"}<ArrowRight size={15} />
                    </button>
                  </form>
                  <DataTable headers={["USER", "EMAIL", "SIGN-IN", "SIMS ROLE / BRANCH", "STATUS", "LAST SIGN-IN", "ACTIONS"]} empty="No user accounts found.">
                    {(administrationUsers.data ?? []).map(user => <tr key={user.id}>
                      <td className="strong-cell">{user.name || "Unnamed user"}</td>
                      <td>{user.email || "—"}{user.email && <small className="record-detail">{user.emailVerifiedAt ? "Email verified" : "Email not verified"}</small>}</td>
                      <td>{user.loginMethod || "—"}</td>
                      <td>{user.role === "admin"
                        ? "Full application administrator"
                        : user.assignments.length
                          ? user.assignments.map(assignment => `${assignment.roleName} · ${assignment.branchName || "All branches"}`).join(", ")
                          : "No role assigned"}</td>
                      <td><StatusBadge status={user.isActive ? "Active" : "Inactive"} /></td>
                      <td>{dateText(user.lastSignedIn)}</td>
                      <td><div className="flex flex-wrap gap-2">
                        {user.role === "admin"
                          ? <span className="text-xs text-slate-500">Managed outside this screen</span>
                          : <>
                            <button type="button" className="button button-secondary" onClick={() => setEditingUserAccess({
                              userId: user.id,
                              email: user.email || "",
                              roleId: String(user.assignments[0]?.roleId ?? ""),
                              branchId: String(user.assignments[0]?.branchId ?? ""),
                            })}>Change access</button>
                            <button type="button" className="button button-secondary" disabled={managedUserStatusUpdate.isPending} onClick={() => managedUserStatusUpdate.mutate({
                              userId: user.id,
                              isActive: !user.isActive,
                            })}>{user.isActive ? "Deactivate" : "Reactivate"}</button>
                            {!user.emailVerifiedAt && user.loginMethod === "local" && <button type="button" className="button button-secondary" disabled={managedUserVerificationResend.isPending} onClick={() => managedUserVerificationResend.mutate({
                              userId: user.id,
                            })}>Resend verification</button>}
                          </>}
                      </div></td>
                    </tr>)}
                  </DataTable>
                  {editingUserAccess && <div className="modal-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget && !managedUserAccessUpdate.isPending) setEditingUserAccess(null);
                  }}>
                    <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="edit-user-access-title">
                      <div className="modal-header"><div><div className="eyebrow">USER ACCESS</div><h2 id="edit-user-access-title">Change role and branch</h2><p>{editingUserAccess.email}</p></div>
                        <button className="icon-button" onClick={() => setEditingUserAccess(null)} aria-label="Close user access dialog" disabled={managedUserAccessUpdate.isPending}><X size={18} /></button>
                      </div>
                      <form className="record-form" onSubmit={submitUserAccess}>
                        <label>SIMS role<select value={editingUserAccess.roleId} onChange={event => setEditingUserAccess({ ...editingUserAccess, roleId: event.target.value })} required>
                          <option value="" disabled>Choose a role</option>
                          {(administration.data?.roles ?? []).filter(role => role.status && !role.deletedAt).map(role => <option value={role.roleId} key={role.roleId}>{role.roleName}</option>)}
                        </select></label>
                        <label>Branch<select value={editingUserAccess.branchId} onChange={event => setEditingUserAccess({ ...editingUserAccess, branchId: event.target.value })} required>
                          <option value="" disabled>Choose a branch</option>
                          {(administration.data?.branches ?? []).filter(branch => branch.status).map(branch => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
                        </select></label>
                        <p className="text-sm text-slate-600">Saving replaces this account’s current SIMS role/branch assignments with the selection above.</p>
                        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setEditingUserAccess(null)} disabled={managedUserAccessUpdate.isPending}>Cancel</button>
                          <button type="submit" className="button button-primary" disabled={managedUserAccessUpdate.isPending || !editingUserAccess.roleId || !editingUserAccess.branchId}>
                            {managedUserAccessUpdate.isPending ? "Saving access…" : "Save access"}
                          </button></div>
                      </form>
                    </section>
                  </div>}
                </>}
            </section>
          )}
          <footer className="content-footer"><span>SIMS&nbsp; · &nbsp;Sales &amp; Inventory Management</span><span>{signedIn ? "Live database data" : "Awaiting authentication"}</span></footer>
        </main>
      </div>

      {createOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setCreateOpen(false); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="create-title">
          <div className="modal-header"><div><div className="eyebrow">DATABASE ENTRY</div><h2 id="create-title">Add {info.singular}</h2><p>{active === "sales" || active === "purchases" ? "This creates a draft only; stock and ledger balances are unchanged." : "This saves to the active branch database."}</p></div>
            <button className="icon-button" onClick={() => setCreateOpen(false)} aria-label="Close dialog"><X size={18} /></button>
          </div>
          <form onSubmit={onSubmit} className="record-form">
            {active === "inventory" && <>
              <label>Product name<input name="productName" required maxLength={200} /></label>
              <div className="form-two"><label>SKU<input name="sku" required maxLength={100} /></label><label>Barcode<input name="barcode" maxLength={100} /></label></div>
              <div className="form-two"><label>Category<select name="categoryId" required defaultValue="">{(inventoryOptions.data?.categories ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
                <label>Unit<select name="unitId" required defaultValue="">{(inventoryOptions.data?.units ?? []).map(row => <option value={row.id} key={row.id}>{row.name} ({row.symbol})</option>)}</select></label></div>
              <div className="form-two"><label>Purchase price<input name="purchasePrice" type="number" step="0.01" min="0" required /></label><label>Selling price<input name="sellingPrice" type="number" step="0.01" min="0" required /></label></div>
              <label>Minimum stock<input name="minimumStock" type="number" step="0.001" min="0" defaultValue="0" /></label>
              <label>Description<input name="description" maxLength={2000} /></label>
            </>}
            {active === "contacts" && <>
              <label>Contact type<select name="contactType"><option value="CUSTOMER">Customer</option><option value="SUPPLIER">Supplier</option><option value="BOTH">Customer and supplier</option></select></label>
              <label>Contact name<input name="contactName" required maxLength={200} /></label>
              <label>Company name<input name="companyName" maxLength={200} /></label>
              <div className="form-two"><label>Phone<input name="phone" maxLength={30} /></label><label>Email<input name="email" type="email" maxLength={150} /></label></div>
              <div className="form-two"><label>Tax number<input name="taxNumber" maxLength={100} /></label><label>Credit limit<input name="creditLimit" type="number" min="0" step="0.01" defaultValue="0" /></label></div>
            </>}
            {active === "sales" && <>
              <label>Customer<select name="customerId" defaultValue=""><option value="">Walk-in customer</option>{(saleOptions.data?.customers ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
              <label>Product<select name="productId" required defaultValue="">{(saleOptions.data?.products ?? []).map(row => <option value={row.id} key={row.id}>{row.sku} · {row.name} · {money(row.price)}</option>)}</select></label>
              <label>Quantity<input name="quantity" type="number" step="0.001" min="0.001" defaultValue="1" required /></label>
            </>}
            {active === "purchases" && <>
              <label>Supplier<select name="supplierId" required defaultValue="">{(purchaseOptions.data?.suppliers ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
              <label>Product<select name="productId" required defaultValue="">{(purchaseOptions.data?.products ?? []).map(row => <option value={row.id} key={row.id}>{row.sku} · {row.name} · {money(row.cost)}</option>)}</select></label>
              <label>Quantity<input name="quantity" type="number" step="0.001" min="0.001" defaultValue="1" required /></label>
            </>}
            {active === "expenses" && <>
              <label>Category<select name="categoryId" required defaultValue="">{(expenseOptions.data ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
              <div className="form-two"><label>Date<input name="expenseDate" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required /></label><label>Amount<input name="totalAmount" type="number" step="0.01" min="0.01" required /></label></div>
              <label>Description<input name="description" maxLength={255} required /></label>
            </>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={productCreate.isPending || contactCreate.isPending || saleCreate.isPending || purchaseCreate.isPending || expenseCreate.isPending}>
                <Plus size={16} />Save {info.singular}
              </button></div>
          </form>
        </section>
      </div>}
      {finalizingDocument && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !finalizationPending) setFinalizingDocument(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="finalize-document-title">
          <div className="modal-header"><div><div className="eyebrow">{finalizingDocument.type === "sale" ? "SALES POSTING" : "PURCHASE POSTING"}</div>
            <h2 id="finalize-document-title">Finalize {finalizingDocument.type === "sale" ? "sales" : "purchase"} invoice</h2>
            <p>{finalizingDocument.invoiceNumber} · {finalizingDocument.contactName}<br />Finalization posts stock and accounting together. This cannot be undone by editing the invoice.</p></div>
            <button className="icon-button" onClick={() => setFinalizingDocument(null)} aria-label="Close finalization dialog" disabled={finalizationPending}><X size={18} /></button>
          </div>
          {!activeFinalizationOptions
            ? <div className="table-empty" role="alert"><b>Finalization options unavailable</b><small>Your permission or accounting-period data is not available. Return to the invoice list and try again.</small></div>
            : activeFinalizationOptions.periods.length === 0
              ? <div className="table-empty" role="alert"><b>No open accounting period</b><small>Open a fiscal year and accounting period before finalizing invoices.</small></div>
              : <form className="record-form" onSubmit={submitFinalization}>
                <label>Posting date<input type="date" value={finalizationDate} onChange={event => setFinalizationDate(event.target.value)} required /></label>
                {!finalizationDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period: {activeFinalizationOptions.periods.map(period => `${period.yearName} ${period.periodName} (${period.startDate} – ${period.endDate})`).join("; ")}.</p>}
                {finalizationError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{finalizationError.message}</p>}
                <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setFinalizingDocument(null)} disabled={finalizationPending}>Cancel</button>
                  <button type="submit" className="button button-primary" disabled={finalizationPending || !finalizationDateValid}>
                    {finalizationPending ? "Posting invoice…" : "Post invoice"}
                  </button></div>
              </form>}
        </section>
      </div>}
      {paymentTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !paymentPending) setPaymentTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="payment-title">
          <div className="modal-header"><div><div className="eyebrow">{paymentTarget.type === "customer" ? "CUSTOMER RECEIPT" : "SUPPLIER PAYMENT"}</div>
            <h2 id="payment-title">{paymentTarget.type === "customer" ? "Receive payment" : "Pay supplier"}</h2>
            <p>{paymentTarget.invoiceNumber} · {paymentTarget.contactName}<br />Remaining balance: {money(paymentTarget.dueAmount)}</p></div>
            <button className="icon-button" onClick={() => setPaymentTarget(null)} aria-label="Close payment dialog" disabled={paymentPending}><X size={18} /></button>
          </div>
          {(paymentTarget.type === "customer" ? salesPaymentOptions.isLoading : purchasePaymentOptions.isLoading)
            ? <div className="table-empty" role="status">Loading payment accounts and methods…</div>
            : !activePaymentOptions
              ? <div className="table-empty" role="alert"><b>Payment options unavailable</b><small>{(paymentTarget.type === "customer" ? salesPaymentOptions.error : purchasePaymentOptions.error)?.message || "No authorized payment options are available."}</small></div>
              : activePaymentOptions.accounts.length === 0 || activePaymentOptions.methods.length === 0
                ? <div className="table-empty" role="alert"><b>Payment setup incomplete</b><small>Configure an active cash or bank account and a payment method before recording payments.</small></div>
                : <form className="record-form" onSubmit={submitPayment}>
                  <label>Amount<input type="text" inputMode="decimal" value={paymentAmount} onChange={event => setPaymentAmount(event.target.value)} pattern="(?:0|[1-9][0-9]{0,12})(?:\\.[0-9]{1,2})?" maxLength={16} required /></label>
                  {paymentAmount !== "" && !paymentAmountValid && <p className="text-sm text-red-700" role="alert">Enter a positive amount up to the remaining balance, with no more than two decimal places.</p>}
                  <label>Payment date<input type="date" value={paymentDate} onChange={event => setPaymentDate(event.target.value)} required /></label>
                  <label>Cash or bank account<select value={paymentAccountId} onChange={event => setPaymentAccountId(event.target.value)} required>
                    <option value="">Select an account</option>{activePaymentOptions.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountName} · {account.accountType}</option>)}
                  </select></label>
                  <label>Payment method<select value={paymentMethodId} onChange={event => setPaymentMethodId(event.target.value)} required>
                    <option value="">Select a method</option>{activePaymentOptions.methods.map(method => <option value={method.paymentMethodId} key={method.paymentMethodId}>{method.methodName}</option>)}
                  </select></label>
                  <label>Reference number<input value={paymentReference} onChange={event => setPaymentReference(event.target.value)} maxLength={100} /></label>
                  {(paymentTarget.type === "customer" ? receiveCustomerPayment.error : paySupplier.error) && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
                    {(paymentTarget.type === "customer" ? receiveCustomerPayment.error : paySupplier.error)?.message}
                  </p>}
                  <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setPaymentTarget(null)} disabled={paymentPending}>Cancel</button>
                    <button type="submit" className="button button-primary" disabled={paymentPending || !paymentAmountValid}>{paymentPending ? "Posting payment…" : paymentTarget.type === "customer" ? "Post receipt" : "Post supplier payment"}</button></div>
                </form>}
        </section>
      </div>}
    </div>
  );
}

function Dashboard({ summary, sales, lowStock, onView }: {
  summary?: { sales: { count: number; total: number }; purchases: { count: number; total: number }; expenses: { count: number; total: number }; products: number; contacts: number };
  sales: { saleId: number; invoiceNumber: string; customerName: string | null; saleDate: string; grandTotal: string; saleStatus: string }[];
  lowStock: { productId: number; productName: string; sku: string; quantityOnHand: number; minimumStock: string }[];
  onView: (path: string) => void;
}) {
  return <>
    <section className="kpi-grid" aria-label="Live branch metrics">
      <Kpi label="Finalized sales" value={money(summary?.sales.total)} note={`${summary?.sales.count ?? 0} invoices`} icon={ShoppingCart} />
      <Kpi label="Finalized purchases" value={money(summary?.purchases.total)} note={`${summary?.purchases.count ?? 0} invoices`} icon={Boxes} />
      <Kpi label="Approved expenses" value={money(summary?.expenses.total)} note={`${summary?.expenses.count ?? 0} expenses`} icon={FileText} />
      <Kpi label="Products / contacts" value={`${summary?.products ?? 0} / ${summary?.contacts ?? 0}`} note="Active records" icon={Users} />
    </section>
    <section className="lower-grid">
      <article className="panel sales-panel"><PanelTitle title="Recent sales" subtitle="Latest invoices in the default branch" action={<button className="text-link" onClick={() => onView("/sales")}>View sales</button>} />
        <DataTable headers={["INVOICE", "CUSTOMER", "DATE", "AMOUNT", "STATUS"]} empty="No sales invoices yet.">
          {sales.slice(0, 5).map(row => <tr key={row.saleId}><td className="strong-cell">{row.invoiceNumber}</td><td>{row.customerName || "Walk-in customer"}</td><td>{dateText(row.saleDate)}</td><td>{money(row.grandTotal)}</td><td><StatusBadge status={row.saleStatus} /></td></tr>)}
        </DataTable>
      </article>
      <article className="panel stock-panel"><PanelTitle title="Stock watch" subtitle="Products at or below reorder level" action={<button className="text-link" onClick={() => onView("/inventory")}>Inventory</button>} />
        {lowStock.length ? lowStock.map(row => <div className="stock-item" key={row.productId}><div><b>{row.productName}</b><small>{row.sku}</small></div><span className="stock-badge urgent"><i />{row.quantityOnHand} on hand</span></div>)
          : <div className="table-empty"><small>No items are at their reorder threshold.</small></div>}
      </article>
    </section>
  </>;
}

function Kpi({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: typeof Wallet }) {
  return <article className="panel kpi-card"><div className="kpi-top"><span>{label}</span><span className="kpi-icon"><Icon size={16} /></span></div><strong>{value}</strong><div className="kpi-foot"><span>{note}</span></div></article>;
}

function PanelTitle({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  return <div className="panel-heading table-title"><div><h2>{title}</h2><p>{subtitle}</p></div>{action}</div>;
}

function DataTable({ headers, empty, children }: { headers: string[]; empty: string; children: React.ReactNode }) {
  const rows = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  return <div className="records-table-wrap"><table className="data-table records-table"><thead><tr>{headers.map(header => <th key={header}>{header}</th>)}</tr></thead>
    <tbody>{rows.length ? rows : <tr><td className="table-empty" colSpan={headers.length}>{empty}</td></tr>}</tbody></table></div>;
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`status-badge ${status.toLowerCase().replaceAll("_", "-")}`}><i />{status.replaceAll("_", " ")}</span>;
}
