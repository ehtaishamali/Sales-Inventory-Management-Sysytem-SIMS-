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
  administration: { title: "Administration", subtitle: "Users, roles, branches, company settings, tax rates, and fiscal periods.", singular: "setting" },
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
type CancelTarget = { type: "sale" | "purchase"; id: number; invoiceNumber: string; contactName: string; status: string };
type ReturnTarget = { type: "sale" | "purchase"; id: number; invoiceNumber: string; contactName: string };
type RefundTarget = { type: "sale" | "purchase"; returnId: number; returnNumber: string; invoiceNumber: string; contactName: string; availableRefund: string };
type NoteApplyTarget = { type: "credit" | "debit"; noteId: number; noteNumber: string; contactId: number; contactName: string; sourceDocumentId: number | null; availableAmount: string };
type ReturnLineDraft = { itemId: number; label: string; remaining: string; unitPrice: string; quantity: string; restock: boolean };
type ExpenseActionTarget = { mode: "approve" | "reject" | "cancel"; expenseId: number; expenseNumber: string; description: string; totalAmount: string; approvalStatus: string };
type ExpensePayTarget = { expenseId: number; expenseNumber: string; description: string; dueAmount: string };
type CancelTransferTarget = { transferId: number; referenceNumber: string; fromAccountName: string; toAccountName: string; amount: string };
type CancelCapitalTarget = { entryId: number; entryNumber: string; entryType: string; accountName: string; amount: string };
type CancelDaybookEntryTarget = { entryId: number; entryNumber: string; entryType: string; accountName: string; amount: string };
type CloseRegisterTarget = { registerId: number; accountName: string; openingBalance: string; expectedBalance: string; openedByUserId: number };
type VariantEditTarget = { variantId: number; productName: string; variantName: string; sizeLabel: string; colorLabel: string; purchasePrice: string; sellingPrice: string; status: boolean };
type DocumentLineDraft = { productId: string; variantId: string; unitId: string; quantity: string };
type PosCartItem = { key: string; productId: number; variantId?: number; label: string; unitId: number; baseUnitId: number; baseSymbol: string; quantity: string };
const emptyDocumentLine = (): DocumentLineDraft => ({ productId: "", variantId: "", unitId: "", quantity: "1" });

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

  const [pageSize, setPageSize] = useState(25);
  const [invPageNum, setInvPageNum] = useState(1);
  const [variantsPageNum, setVariantsPageNum] = useState(1);
  const [contactsPageNum, setContactsPageNum] = useState(1);
  const [salesPageNum, setSalesPageNum] = useState(1);
  const [posSessionsPageNum, setPosSessionsPageNum] = useState(1);
  const [purchasesPageNum, setPurchasesPageNum] = useState(1);
  const [expensesPageNum, setExpensesPageNum] = useState(1);
  const [dayBookPageNum, setDayBookPageNum] = useState(1);
  const [transfersPageNum, setTransfersPageNum] = useState(1);
  const [capitalPageNum, setCapitalPageNum] = useState(1);
  const [daybookEntriesPageNum, setDaybookEntriesPageNum] = useState(1);
  const [registerSessionsPageNum, setRegisterSessionsPageNum] = useState(1);
  const [journalsPageNum, setJournalsPageNum] = useState(1);
  const [trialBalancePageNum, setTrialBalancePageNum] = useState(1);
  const [usersPageNum, setUsersPageNum] = useState(1);

  const summary = trpc.erp.dashboard.summary.useQuery(undefined, { enabled: signedIn });
  const inventory = trpc.erp.inventory.list.useQuery({ search: search || undefined }, { enabled: signedIn && active === "dashboard" });
  const inventoryPage = trpc.erp.inventory.page.useQuery({ search: search || undefined, page: invPageNum, pageSize }, { enabled: signedIn && active === "inventory" });
  const inventoryOptions = trpc.erp.inventory.options.useQuery(undefined, { enabled: signedIn && active === "inventory" });
  const inventoryVariants = trpc.erp.inventory.variantsPage.useQuery({ search: search || undefined, page: variantsPageNum, pageSize }, { enabled: signedIn && active === "inventory" });
  const inventoryConversions = trpc.erp.inventory.unitConversions.useQuery(undefined, { enabled: signedIn && active === "inventory" });
  const contactsPage = trpc.erp.contacts.page.useQuery({ search: search || undefined, page: contactsPageNum, pageSize }, { enabled: signedIn && active === "contacts" });
  const sales = trpc.erp.sales.list.useQuery(undefined, { enabled: signedIn && active === "dashboard" });
  const salesPage = trpc.erp.sales.page.useQuery({ search: search || undefined, page: salesPageNum, pageSize }, { enabled: signedIn && active === "sales" });
  const saleOptions = trpc.erp.sales.options.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesPaymentOptions = trpc.erp.sales.paymentOptions.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesFinalizationOptions = trpc.erp.sales.finalizationOptions.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesCancelOptions = trpc.erp.sales.cancelOptions.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesReturnOptions = trpc.erp.sales.returnOptions.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesRefundOptions = trpc.erp.sales.refundOptions.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesReturns = trpc.erp.sales.returns.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const salesCreditNotes = trpc.erp.sales.creditNotes.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const posOptions = trpc.erp.pos.options.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const posActiveSession = trpc.erp.pos.activeSession.useQuery(undefined, { enabled: signedIn && active === "sales" });
  const posSessionsPage = trpc.erp.pos.sessionsPage.useQuery({ page: posSessionsPageNum, pageSize }, { enabled: signedIn && active === "sales" });
  const purchasesPage = trpc.erp.purchases.page.useQuery({ search: search || undefined, page: purchasesPageNum, pageSize }, { enabled: signedIn && active === "purchases" });
  const purchaseOptions = trpc.erp.purchases.options.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchasePaymentOptions = trpc.erp.purchases.paymentOptions.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchaseFinalizationOptions = trpc.erp.purchases.finalizationOptions.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchaseCancelOptions = trpc.erp.purchases.cancelOptions.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchaseReturnOptions = trpc.erp.purchases.returnOptions.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchaseRefundOptions = trpc.erp.purchases.refundOptions.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchaseReturns = trpc.erp.purchases.returns.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const purchaseDebitNotes = trpc.erp.purchases.debitNotes.useQuery(undefined, { enabled: signedIn && active === "purchases" });
  const expensesPage = trpc.erp.expenses.page.useQuery({ search: search || undefined, page: expensesPageNum, pageSize }, { enabled: signedIn && active === "expenses" });
  const expenseOptions = trpc.erp.expenses.options.useQuery(undefined, { enabled: signedIn && active === "expenses" });
  const expensePayeeOptions = trpc.erp.expenses.payeeOptions.useQuery(undefined, { enabled: signedIn && active === "expenses" });
  const expenseApprovalOptions = trpc.erp.expenses.approvalOptions.useQuery(undefined, { enabled: signedIn && active === "expenses" });
  const expensePaymentOptions = trpc.erp.expenses.paymentOptions.useQuery(undefined, { enabled: signedIn && active === "expenses" });
  const expensePaymentsList = trpc.erp.expenses.payments.useQuery(undefined, { enabled: signedIn && active === "expenses" });
  const dayBookPage = trpc.erp.dayBook.page.useQuery({ search: search || undefined, page: dayBookPageNum, pageSize }, { enabled: signedIn && active === "day-book" });
  const accounts = trpc.erp.dayBook.accounts.useQuery(undefined, { enabled: signedIn && active === "day-book" });
  const accountTransfersPage = trpc.erp.dayBook.transfersPage.useQuery({ search: search || undefined, page: transfersPageNum, pageSize }, { enabled: signedIn && active === "day-book" });
  const accountTransferOptions = trpc.erp.dayBook.transferOptions.useQuery(undefined, { enabled: signedIn && active === "day-book" });
  const capitalEntriesPage = trpc.erp.dayBook.capitalEntriesPage.useQuery({ search: search || undefined, page: capitalPageNum, pageSize }, { enabled: signedIn && active === "day-book" });
  const capitalOptions = trpc.erp.dayBook.capitalOptions.useQuery(undefined, { enabled: signedIn && active === "day-book" });
  const daybookEntriesPage = trpc.erp.dayBook.entriesPage.useQuery({ search: search || undefined, page: daybookEntriesPageNum, pageSize }, { enabled: signedIn && active === "day-book" });
  const daybookEntryOptions = trpc.erp.dayBook.entryOptions.useQuery(undefined, { enabled: signedIn && active === "day-book" });
  const registerSessionsPage = trpc.erp.dayBook.registerSessionsPage.useQuery({ page: registerSessionsPageNum, pageSize }, { enabled: signedIn && active === "day-book" });
  const registerOptions = trpc.erp.dayBook.registerOptions.useQuery(undefined, { enabled: signedIn && active === "day-book" });
  const journalsPage = trpc.erp.accounting.journalsPage.useQuery({ search: search || undefined, page: journalsPageNum, pageSize }, { enabled: signedIn && active === "accounting" });
  const trialBalancePage = trpc.erp.accounting.trialBalancePage.useQuery({ search: search || undefined, page: trialBalancePageNum, pageSize }, { enabled: signedIn && active === "accounting" });
  const journalPostingOptions = trpc.erp.accounting.postingOptions.useQuery(undefined, { enabled: signedIn && active === "accounting" });
  const accountingReportOptions = trpc.erp.accounting.reportOptions.useQuery(undefined, { enabled: signedIn && active === "accounting" });
  const [accountingTab, setAccountingTab] = useState<"journals" | "account-ledger" | "contact-ledger" | "aging" | "statements" | "stock-valuation">("journals");
  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [ledgerContactId, setLedgerContactId] = useState("");
  const [reportFromDate, setReportFromDate] = useState("");
  const [reportToDate, setReportToDate] = useState(localDateInput);
  const [agingPartyType, setAgingPartyType] = useState<"CUSTOMER" | "SUPPLIER">("CUSTOMER");
  const [agingAsOfDate, setAgingAsOfDate] = useState(localDateInput);
  const accountLedgerQuery = trpc.erp.accounting.accountLedger.useQuery(
    { accountId: Number(ledgerAccountId), fromDate: reportFromDate || undefined, toDate: reportToDate || undefined },
    { enabled: signedIn && active === "accounting" && accountingTab === "account-ledger" && Boolean(ledgerAccountId) },
  );
  const contactLedgerQuery = trpc.erp.accounting.contactLedger.useQuery(
    { contactId: Number(ledgerContactId), fromDate: reportFromDate || undefined, toDate: reportToDate || undefined },
    { enabled: signedIn && active === "accounting" && accountingTab === "contact-ledger" && Boolean(ledgerContactId) },
  );
  const agingQuery = trpc.erp.accounting.aging.useQuery(
    { partyType: agingPartyType, asOfDate: agingAsOfDate || undefined },
    { enabled: signedIn && active === "accounting" && accountingTab === "aging" },
  );
  const statementsQuery = trpc.erp.accounting.financialStatements.useQuery(
    { fromDate: reportFromDate || undefined, toDate: reportToDate || undefined },
    { enabled: signedIn && active === "accounting" && accountingTab === "statements" },
  );
  const stockValuationQuery = trpc.erp.accounting.stockValuation.useQuery(
    undefined,
    { enabled: signedIn && active === "accounting" && accountingTab === "stock-valuation" },
  );
  const [journalDate, setJournalDate] = useState(localDateInput);
  const [journalDescription, setJournalDescription] = useState("");
  const [journalLinesDraft, setJournalLinesDraft] = useState<JournalLineDraft[]>([emptyJournalLine(), emptyJournalLine()]);
  const [reversingJournal, setReversingJournal] = useState<{ journalId: number; journalNumber: string } | null>(null);
  const [reversalDate, setReversalDate] = useState(localDateInput);
  const [reversalDescription, setReversalDescription] = useState("");
  const [paymentTarget, setPaymentTarget] = useState<PaymentTarget | null>(null);
  const [finalizingDocument, setFinalizingDocument] = useState<FinalizeTarget | null>(null);
  const [finalizationDate, setFinalizationDate] = useState(localDateInput);
  const [cancellingDocument, setCancellingDocument] = useState<CancelTarget | null>(null);
  const [cancelDate, setCancelDate] = useState(localDateInput);
  const [cancelReason, setCancelReason] = useState("");
  const [returningDocument, setReturningDocument] = useState<ReturnTarget | null>(null);
  const [returnDate, setReturnDate] = useState(localDateInput);
  const [returnReason, setReturnReason] = useState("");
  const [returnLinesDraft, setReturnLinesDraft] = useState<ReturnLineDraft[]>([]);
  const [refundTarget, setRefundTarget] = useState<RefundTarget | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundDate, setRefundDate] = useState(localDateInput);
  const [refundAccountId, setRefundAccountId] = useState("");
  const [refundMethodId, setRefundMethodId] = useState("");
  const [refundReference, setRefundReference] = useState("");
  const [noteTarget, setNoteTarget] = useState<NoteApplyTarget | null>(null);
  const [noteTargetInvoiceId, setNoteTargetInvoiceId] = useState("");
  const [expenseActionTarget, setExpenseActionTarget] = useState<ExpenseActionTarget | null>(null);
  const [expenseActionDate, setExpenseActionDate] = useState(localDateInput);
  const [expenseActionReason, setExpenseActionReason] = useState("");
  const [expensePayTarget, setExpensePayTarget] = useState<ExpensePayTarget | null>(null);
  const [expensePayAmount, setExpensePayAmount] = useState("");
  const [expensePayDate, setExpensePayDate] = useState(localDateInput);
  const [expensePayAccountId, setExpensePayAccountId] = useState("");
  const [expensePayMethodId, setExpensePayMethodId] = useState("");
  const [expensePayReference, setExpensePayReference] = useState("");
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferFromId, setTransferFromId] = useState("");
  const [transferToId, setTransferToId] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferDate, setTransferDate] = useState(localDateInput);
  const [transferReference, setTransferReference] = useState("");
  const [transferDescription, setTransferDescription] = useState("");
  const [cancelTransferTarget, setCancelTransferTarget] = useState<CancelTransferTarget | null>(null);
  const [cancelTransferDate, setCancelTransferDate] = useState(localDateInput);
  const [cancelTransferReason, setCancelTransferReason] = useState("");
  const [capitalModalType, setCapitalModalType] = useState<"INVESTMENT" | "DRAWING" | null>(null);
  const [capitalAccountId, setCapitalAccountId] = useState("");
  const [capitalEquityId, setCapitalEquityId] = useState("");
  const [capitalAmount, setCapitalAmount] = useState("");
  const [capitalDate, setCapitalDate] = useState(localDateInput);
  const [capitalReference, setCapitalReference] = useState("");
  const [capitalDescription, setCapitalDescription] = useState("");
  const [cancelCapitalTarget, setCancelCapitalTarget] = useState<CancelCapitalTarget | null>(null);
  const [cancelCapitalDate, setCancelCapitalDate] = useState(localDateInput);
  const [cancelCapitalReason, setCancelCapitalReason] = useState("");
  const [entryModalType, setEntryModalType] = useState<"RECEIPT" | "PAYMENT" | null>(null);
  const [entryAccountId, setEntryAccountId] = useState("");
  const [entryOffsetGlId, setEntryOffsetGlId] = useState("");
  const [entryContactId, setEntryContactId] = useState("");
  const [entryAmount, setEntryAmount] = useState("");
  const [entryDate, setEntryDate] = useState(localDateInput);
  const [entryReference, setEntryReference] = useState("");
  const [entryDescription, setEntryDescription] = useState("");
  const [cancelEntryTarget, setCancelEntryTarget] = useState<CancelDaybookEntryTarget | null>(null);
  const [cancelEntryDate, setCancelEntryDate] = useState(localDateInput);
  const [cancelEntryReason, setCancelEntryReason] = useState("");
  const [openRegisterModal, setOpenRegisterModal] = useState(false);
  const [registerAccountId, setRegisterAccountId] = useState("");
  const [registerOpeningBalance, setRegisterOpeningBalance] = useState("0.00");
  const [closeRegisterTarget, setCloseRegisterTarget] = useState<CloseRegisterTarget | null>(null);
  const [registerClosingBalance, setRegisterClosingBalance] = useState("0.00");
  const [registerForceClose, setRegisterForceClose] = useState(false);
  const [registerCloseNotes, setRegisterCloseNotes] = useState("");
  const [variantModalOpen, setVariantModalOpen] = useState(false);
  const [variantProductId, setVariantProductId] = useState("");
  const [variantName, setVariantName] = useState("");
  const [variantSize, setVariantSize] = useState("");
  const [variantColor, setVariantColor] = useState("");
  const [variantSku, setVariantSku] = useState("");
  const [variantBarcode, setVariantBarcode] = useState("");
  const [variantPurchasePrice, setVariantPurchasePrice] = useState("");
  const [variantSellingPrice, setVariantSellingPrice] = useState("");
  const [editingVariant, setEditingVariant] = useState<VariantEditTarget | null>(null);
  const [conversionModalOpen, setConversionModalOpen] = useState(false);
  const [convProductId, setConvProductId] = useState("");
  const [convFromUnitId, setConvFromUnitId] = useState("");
  const [convToUnitId, setConvToUnitId] = useState("");
  const [convFactor, setConvFactor] = useState("12");
  const [draftPartyId, setDraftPartyId] = useState("");
  const [draftLines, setDraftLines] = useState<DocumentLineDraft[]>([emptyDocumentLine()]);
  const [salesTab, setSalesTab] = useState<"invoices" | "pos">("invoices");
  const [posOpenModal, setPosOpenModal] = useState(false);
  const [posWarehouseId, setPosWarehouseId] = useState("");
  const [posOpeningCash, setPosOpeningCash] = useState("0.00");
  const [posCashModalType, setPosCashModalType] = useState<"CASH_IN" | "CASH_OUT" | null>(null);
  const [posCashAmount, setPosCashAmount] = useState("");
  const [posCashNotes, setPosCashNotes] = useState("");
  const [posCloseTarget, setPosCloseTarget] = useState<{ sessionId: number; expectedCash: string; openingCash: string; ownerId: number } | null>(null);
  const [posActualCash, setPosActualCash] = useState("0.00");
  const [posForceClose, setPosForceClose] = useState(false);
  const [posCloseNotes, setPosCloseNotes] = useState("");
  const [posSearch, setPosSearch] = useState("");
  const [posCart, setPosCart] = useState<PosCartItem[]>([]);
  const [posCustomerId, setPosCustomerId] = useState("");
  const [posSaleDate, setPosSaleDate] = useState(localDateInput);
  const [posDiscount, setPosDiscount] = useState("0.00");
  const [posTendered, setPosTendered] = useState("");
  const [posAccountId, setPosAccountId] = useState("");
  const [posMethodId, setPosMethodId] = useState("");
  const [posReference, setPosReference] = useState("");
  const [posNotes, setPosNotes] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(localDateInput);
  const [paymentAccountId, setPaymentAccountId] = useState("");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [fiscalYearStart, setFiscalYearStart] = useState("");
  const [fiscalYearEnd, setFiscalYearEnd] = useState("");
  const [adminTab, setAdminTab] = useState<"users" | "roles" | "branches" | "settings" | "fiscal" | "audit">("users");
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
    addRoleId: string;
    addBranchId: string;
    overridePermissionId: string;
    overrideBranchId: string;
    overrideMode: "ALLOW" | "DENY" | "INHERIT";
  } | null>(null);
  const [editingUserProfile, setEditingUserProfile] = useState<{
    userId: number;
    name: string;
    email: string;
  } | null>(null);
  const [resettingUserPassword, setResettingUserPassword] = useState<{
    userId: number;
    email: string;
    newPassword: string;
  } | null>(null);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleDescription, setNewRoleDescription] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [editRoleName, setEditRoleName] = useState("");
  const [editRoleDescription, setEditRoleDescription] = useState("");
  const [editRoleStatus, setEditRoleStatus] = useState(true);
  const [rolePermIds, setRolePermIds] = useState<number[]>([]);
  const [newBranchCode, setNewBranchCode] = useState("");
  const [newBranchName, setNewBranchName] = useState("");
  const [newBranchAddress, setNewBranchAddress] = useState("");
  const [newBranchPhone, setNewBranchPhone] = useState("");
  const [newBranchDefault, setNewBranchDefault] = useState(false);
  const [newBranchInitDefaults, setNewBranchInitDefaults] = useState(true);
  const [editingBranch, setEditingBranch] = useState<{
    branchId: number;
    branchCode: string;
    branchName: string;
    address: string;
    phone: string;
    status: boolean;
    isDefault: boolean;
  } | null>(null);
  const [settingsBranchScope, setSettingsBranchScope] = useState("");
  const [settingValuesDraft, setSettingValuesDraft] = useState<Record<string, string>>({});
  const [customSettingKey, setCustomSettingKey] = useState("");
  const [customSettingGroup, setCustomSettingGroup] = useState("general");
  const [customSettingValue, setCustomSettingValue] = useState("");
  const [newTaxName, setNewTaxName] = useState("");
  const [newTaxPercentage, setNewTaxPercentage] = useState("0");
  const [newTaxType, setNewTaxType] = useState<"SALES" | "PURCHASE" | "BOTH">("BOTH");
  const [editingTaxRate, setEditingTaxRate] = useState<{
    taxId: number;
    taxName: string;
    taxPercentage: string;
    taxType: "SALES" | "PURCHASE" | "BOTH";
    status: boolean;
  } | null>(null);
  const [periodFiscalYearFilter, setPeriodFiscalYearFilter] = useState("");
  const [auditModuleFilter, setAuditModuleFilter] = useState("");
  const [auditActionFilter, setAuditActionFilter] = useState("");
  const [auditRecordTypeFilter, setAuditRecordTypeFilter] = useState("");
  const [auditUserFilter, setAuditUserFilter] = useState("");
  const [auditBranchFilter, setAuditBranchFilter] = useState("");
  const [auditFromDate, setAuditFromDate] = useState("");
  const [auditToDate, setAuditToDate] = useState("");
  const [auditSearch, setAuditSearch] = useState("");
  const [auditOffset, setAuditOffset] = useState(0);
  const [inspectingAuditEvent, setInspectingAuditEvent] = useState<{
    auditId: number;
    createdAt: Date | string;
    userName: string | null;
    userEmail: string | null;
    branchCode: string | null;
    branchName: string | null;
    moduleName: string;
    action: string;
    recordType: string | null;
    recordId: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    oldValues: unknown;
    newValues: unknown;
  } | null>(null);
  const administration = trpc.erp.administration.overview.useQuery(undefined, {
    enabled: signedIn && me.data?.role === "admin" && active === "administration",
  });
  const administrationUsers = trpc.erp.administration.usersPage.useQuery(
    { search: search || undefined, page: usersPageNum, pageSize },
    { enabled: signedIn && me.data?.role === "admin" && active === "administration" },
  );
  const auditLogOptions = trpc.erp.administration.auditLogOptions.useQuery(undefined, {
    enabled: signedIn && me.data?.role === "admin" && active === "administration" && adminTab === "audit",
  });
  const auditLogsQuery = trpc.erp.administration.auditLogs.useQuery({
    moduleName: auditModuleFilter || undefined,
    action: auditActionFilter || undefined,
    recordType: auditRecordTypeFilter || undefined,
    userId: auditUserFilter ? Number(auditUserFilter) : undefined,
    branchId: auditBranchFilter ? Number(auditBranchFilter) : undefined,
    fromDate: auditFromDate || undefined,
    toDate: auditToDate || undefined,
    search: auditSearch.trim() || undefined,
    limit: 50,
    offset: auditOffset,
  }, {
    enabled: signedIn && me.data?.role === "admin" && active === "administration" && adminTab === "audit",
  });
  const saleReturnableItems = trpc.erp.sales.returnableItems.useQuery(
    { saleId: returningDocument?.id ?? 0 },
    { enabled: signedIn && returningDocument?.type === "sale" },
  );
  const purchaseReturnableItems = trpc.erp.purchases.returnableItems.useQuery(
    { purchaseId: returningDocument?.id ?? 0 },
    { enabled: signedIn && returningDocument?.type === "purchase" },
  );

  const invalidateWorkspace = async () => {
    await utils.erp.invalidate();
  };
  const productCreate = trpc.erp.inventory.create.useMutation({
    onSuccess: async () => { toast.success("Product added"); setCreateOpen(false); await invalidateWorkspace(); },
    onError: error => toast.error(error.message),
  });
  const variantCreate = trpc.erp.inventory.createVariant.useMutation({
    onSuccess: async () => {
      toast.success("Product variant added");
      setVariantModalOpen(false);
      setVariantName(""); setVariantSize(""); setVariantColor(""); setVariantSku(""); setVariantBarcode("");
      await invalidateWorkspace();
    },
    onError: error => toast.error(error.message),
  });
  const variantUpdate = trpc.erp.inventory.updateVariant.useMutation({
    onSuccess: async () => {
      toast.success("Product variant updated");
      setEditingVariant(null);
      await invalidateWorkspace();
    },
    onError: error => toast.error(error.message),
  });
  const conversionCreate = trpc.erp.inventory.createUnitConversion.useMutation({
    onSuccess: async () => {
      toast.success("Unit conversion saved");
      setConversionModalOpen(false);
      await invalidateWorkspace();
    },
    onError: error => toast.error(error.message),
  });
  const conversionDeactivate = trpc.erp.inventory.deactivateUnitConversion.useMutation({
    onSuccess: async () => {
      toast.success("Unit conversion removed");
      await invalidateWorkspace();
    },
    onError: error => toast.error(error.message),
  });
  const contactCreate = trpc.erp.contacts.create.useMutation({
    onSuccess: async () => { toast.success("Contact added"); setCreateOpen(false); await utils.erp.contacts.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const saleCreate = trpc.erp.sales.createDraft.useMutation({
    onSuccess: async () => { toast.success("Sales invoice saved as a draft"); setCreateOpen(false); await utils.erp.sales.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const invalidatePos = async () => {
    await utils.erp.invalidate();
  };
  const posOpenSessionMutation = trpc.erp.pos.openSession.useMutation({
    onSuccess: async result => {
      toast.success(`POS session #${result.sessionId} opened (${result.warehouseName})`);
      setPosOpenModal(false);
      await invalidatePos();
    },
    onError: error => toast.error(error.message),
  });
  const posCashMovementMutation = trpc.erp.pos.cashMovement.useMutation({
    onSuccess: async result => {
      toast.success(`Drawer updated · Expected cash ${money(result.expectedCash)}`);
      setPosCashModalType(null);
      setPosCashAmount("");
      setPosCashNotes("");
      await invalidatePos();
    },
    onError: error => toast.error(error.message),
  });
  const posCloseSessionMutation = trpc.erp.pos.closeSession.useMutation({
    onSuccess: async result => {
      toast.success(`POS session ${result.sessionStatus === "FORCE_CLOSED" ? "force-closed" : "closed"} · variance ${money(result.cashDifference)}`);
      setPosCloseTarget(null);
      setPosCloseNotes("");
      setPosCart([]);
      await invalidatePos();
    },
    onError: error => toast.error(error.message),
  });
  const posCheckoutMutation = trpc.erp.pos.checkout.useMutation({
    onSuccess: async result => {
      toast.success(`POS sale ${result.invoiceNumber} completed · ${money(result.grandTotal)}`);
      setPosCart([]);
      setPosDiscount("0.00");
      setPosTendered("");
      setPosReference("");
      setPosNotes("");
      await invalidatePos();
    },
  });
  const purchaseCreate = trpc.erp.purchases.createDraft.useMutation({
    onSuccess: async () => { toast.success("Purchase invoice saved as a draft"); setCreateOpen(false); await utils.erp.purchases.list.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const invalidateExpenses = async () => {
    await Promise.all([
      utils.erp.expenses.list.invalidate(),
      utils.erp.expenses.payments.invalidate(),
      utils.erp.accounting.journals.invalidate(),
      utils.erp.accounting.trialBalance.invalidate(),
      utils.erp.dayBook.list.invalidate(),
      utils.erp.dayBook.accounts.invalidate(),
      utils.erp.dashboard.summary.invalidate(),
    ]);
  };
  const expenseCreate = trpc.erp.expenses.createPending.useMutation({
    onSuccess: async () => { toast.success("Expense submitted for approval"); setCreateOpen(false); await invalidateExpenses(); },
    onError: error => toast.error(error.message),
  });
  const expenseApprove = trpc.erp.expenses.approve.useMutation({
    onSuccess: async result => {
      toast.success(`Expense approved and posted · ${result.journalNumber}`);
      setExpenseActionTarget(null);
      await invalidateExpenses();
    },
  });
  const expenseReject = trpc.erp.expenses.reject.useMutation({
    onSuccess: async () => {
      toast.success("Expense rejected");
      setExpenseActionTarget(null);
      setExpenseActionReason("");
      await invalidateExpenses();
    },
  });
  const expenseCancel = trpc.erp.expenses.cancel.useMutation({
    onSuccess: async result => {
      toast.success(result.reversalJournalNumber ? `Expense cancelled · ${result.reversalJournalNumber}` : "Pending expense cancelled");
      setExpenseActionTarget(null);
      setExpenseActionReason("");
      await invalidateExpenses();
    },
  });
  const expensePay = trpc.erp.expenses.pay.useMutation({
    onSuccess: async result => {
      toast.success(`Expense payment posted · ${result.dueAmount} remaining`);
      setExpensePayTarget(null);
      setExpensePayAmount("");
      setExpensePayReference("");
      await invalidateExpenses();
    },
  });
  const invalidateDayBookTransfers = async () => {
    await Promise.all([
      utils.erp.dayBook.list.invalidate(),
      utils.erp.dayBook.accounts.invalidate(),
      utils.erp.dayBook.transfers.invalidate(),
      utils.erp.dayBook.transferOptions.invalidate(),
      utils.erp.dayBook.capitalEntries.invalidate(),
      utils.erp.dayBook.capitalOptions.invalidate(),
      utils.erp.dayBook.entries.invalidate(),
      utils.erp.dayBook.entryOptions.invalidate(),
      utils.erp.dayBook.registerSessions.invalidate(),
      utils.erp.dayBook.registerOptions.invalidate(),
      utils.erp.accounting.journals.invalidate(),
      utils.erp.accounting.trialBalance.invalidate(),
    ]);
  };
  const daybookEntryPost = trpc.erp.dayBook.postEntry.useMutation({
    onSuccess: async result => {
      toast.success(`${result.entryType === "RECEIPT" ? "Cash receipt" : "Cash payment"} ${result.entryNumber} posted · ${result.journalNumber}`);
      setEntryModalType(null);
      setEntryAmount("");
      setEntryReference("");
      setEntryDescription("");
      await invalidateDayBookTransfers();
    },
  });
  const daybookEntryCancel = trpc.erp.dayBook.cancelEntry.useMutation({
    onSuccess: async result => {
      toast.success(`Day-book entry cancelled · ${result.reversalJournalNumber}`);
      setCancelEntryTarget(null);
      setCancelEntryReason("");
      await invalidateDayBookTransfers();
    },
  });
  const registerOpenMutation = trpc.erp.dayBook.openRegister.useMutation({
    onSuccess: async result => {
      toast.success(`Register opened for ${result.accountName}`);
      setOpenRegisterModal(false);
      await invalidateDayBookTransfers();
    },
  });
  const registerCloseMutation = trpc.erp.dayBook.closeRegister.useMutation({
    onSuccess: async result => {
      toast.success(`Register ${result.status === "FORCE_CLOSED" ? "force-closed" : "closed"} · variance ${money(result.variance)}`);
      setCloseRegisterTarget(null);
      setRegisterCloseNotes("");
      await invalidateDayBookTransfers();
    },
  });
  const capitalPost = trpc.erp.dayBook.postCapitalEntry.useMutation({
    onSuccess: async result => {
      toast.success(`${result.entryType === "INVESTMENT" ? "Capital investment" : "Withdrawal"} ${result.entryNumber} posted · ${result.journalNumber}`);
      setCapitalModalType(null);
      setCapitalAmount("");
      setCapitalReference("");
      setCapitalDescription("");
      await invalidateDayBookTransfers();
    },
  });
  const capitalCancel = trpc.erp.dayBook.cancelCapitalEntry.useMutation({
    onSuccess: async result => {
      toast.success(`Capital entry cancelled · ${result.reversalJournalNumber}`);
      setCancelCapitalTarget(null);
      setCancelCapitalReason("");
      await invalidateDayBookTransfers();
    },
  });
  const accountTransferCreate = trpc.erp.dayBook.transferAccounts.useMutation({
    onSuccess: async result => {
      toast.success(`Transfer ${result.referenceNumber} posted · ${result.journalNumber}`);
      setTransferModalOpen(false);
      setTransferAmount("");
      setTransferReference("");
      setTransferDescription("");
      await invalidateDayBookTransfers();
    },
  });
  const accountTransferCancel = trpc.erp.dayBook.cancelTransfer.useMutation({
    onSuccess: async result => {
      toast.success(`Transfer cancelled · ${result.reversalJournalNumber}`);
      setCancelTransferTarget(null);
      setCancelTransferReason("");
      await invalidateDayBookTransfers();
    },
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
      utils.erp.sales.returns.invalidate(),
      utils.erp.sales.creditNotes.invalidate(),
      utils.erp.purchases.list.invalidate(),
      utils.erp.purchases.returns.invalidate(),
      utils.erp.purchases.debitNotes.invalidate(),
      utils.erp.inventory.list.invalidate(),
      utils.erp.accounting.journals.invalidate(),
      utils.erp.accounting.trialBalance.invalidate(),
      utils.erp.dayBook.list.invalidate(),
      utils.erp.dayBook.accounts.invalidate(),
      utils.erp.dashboard.summary.invalidate(),
    ]);
  };
  const saleCancel = trpc.erp.sales.cancel.useMutation({
    onSuccess: async result => {
      toast.success(result.reversalJournalNumber ? `Sales invoice cancelled · ${result.reversalJournalNumber}` : "Draft sales invoice cancelled");
      setCancellingDocument(null);
      setCancelReason("");
      await invalidateFinalizedDocument();
    },
  });
  const purchaseCancel = trpc.erp.purchases.cancel.useMutation({
    onSuccess: async result => {
      toast.success(result.reversalJournalNumber ? `Purchase invoice cancelled · ${result.reversalJournalNumber}` : "Draft purchase invoice cancelled");
      setCancellingDocument(null);
      setCancelReason("");
      await invalidateFinalizedDocument();
    },
  });
  const saleReturnCreate = trpc.erp.sales.createReturn.useMutation({
    onSuccess: async result => {
      toast.success(result.creditNoteNumber
        ? `Sales return ${result.returnNumber} posted · Credit note ${result.creditNoteNumber}`
        : `Sales return ${result.returnNumber} posted`);
      setReturningDocument(null);
      setReturnReason("");
      setReturnLinesDraft([]);
      await invalidateFinalizedDocument();
    },
  });
  const purchaseReturnCreate = trpc.erp.purchases.createReturn.useMutation({
    onSuccess: async result => {
      toast.success(result.debitNoteNumber
        ? `Purchase return ${result.returnNumber} posted · Debit note ${result.debitNoteNumber}`
        : `Purchase return ${result.returnNumber} posted`);
      setReturningDocument(null);
      setReturnReason("");
      setReturnLinesDraft([]);
      await invalidateFinalizedDocument();
    },
  });
  const saleRefundCreate = trpc.erp.sales.issueRefund.useMutation({
    onSuccess: async result => {
      toast.success(`Customer refund posted · ${result.journalNumber}`);
      setRefundTarget(null);
      setRefundAmount("");
      setRefundReference("");
      await invalidateFinalizedDocument();
    },
  });
  const purchaseRefundCreate = trpc.erp.purchases.receiveRefund.useMutation({
    onSuccess: async result => {
      toast.success(`Supplier refund posted · ${result.journalNumber}`);
      setRefundTarget(null);
      setRefundAmount("");
      setRefundReference("");
      await invalidateFinalizedDocument();
    },
  });
  const creditNoteApply = trpc.erp.sales.applyCreditNote.useMutation({
    onSuccess: async result => {
      toast.success(`Credit note applied (${money(result.appliedAmount)})`);
      setNoteTarget(null);
      setNoteTargetInvoiceId("");
      await invalidateFinalizedDocument();
    },
  });
  const debitNoteApply = trpc.erp.purchases.applyDebitNote.useMutation({
    onSuccess: async result => {
      toast.success(`Debit note applied (${money(result.appliedAmount)})`);
      setNoteTarget(null);
      setNoteTargetInvoiceId("");
      await invalidateFinalizedDocument();
    },
  });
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
  const managedUserProfileUpdate = trpc.erp.administration.updateUserProfile.useMutation({
    onSuccess: async () => {
      toast.success("User profile updated");
      setEditingUserProfile(null);
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const managedUserPasswordReset = trpc.erp.administration.resetUserPassword.useMutation({
    onSuccess: async () => {
      toast.success("Password reset and active sessions revoked");
      setResettingUserPassword(null);
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const managedUserRoleAdd = trpc.erp.administration.addUserRoleAssignment.useMutation({
    onSuccess: async () => {
      toast.success("Additional role assignment added");
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const managedUserRoleRemove = trpc.erp.administration.removeUserRoleAssignment.useMutation({
    onSuccess: async () => {
      toast.success("Role assignment removed");
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const managedUserPermissionOverride = trpc.erp.administration.setUserPermissionOverride.useMutation({
    onSuccess: async () => {
      toast.success("User permission override updated");
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const roleCreateMutation = trpc.erp.administration.createRole.useMutation({
    onSuccess: async res => {
      toast.success("Role created");
      setNewRoleName("");
      setNewRoleDescription("");
      setSelectedRoleId(String(res.roleId));
      await utils.erp.administration.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const roleUpdateMutation = trpc.erp.administration.updateRole.useMutation({
    onSuccess: async () => {
      toast.success("Role updated");
      await utils.erp.administration.overview.invalidate();
      await utils.erp.administration.users.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const rolePermissionsMutation = trpc.erp.administration.setRolePermissions.useMutation({
    onSuccess: async res => {
      toast.success(`Role permissions saved (${res.count} enabled)`);
      await utils.erp.administration.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const branchCreateMutation = trpc.erp.administration.createBranch.useMutation({
    onSuccess: async () => {
      toast.success("Branch created");
      setNewBranchCode("");
      setNewBranchName("");
      setNewBranchAddress("");
      setNewBranchPhone("");
      setNewBranchDefault(false);
      setNewBranchInitDefaults(true);
      await utils.erp.administration.overview.invalidate();
      await invalidateWorkspace();
    },
    onError: error => toast.error(error.message),
  });
  const branchUpdateMutation = trpc.erp.administration.updateBranch.useMutation({
    onSuccess: async () => {
      toast.success("Branch updated");
      setEditingBranch(null);
      await utils.erp.administration.overview.invalidate();
      await utils.erp.administration.users.invalidate();
      await invalidateWorkspace();
    },
    onError: error => toast.error(error.message),
  });
  const periodStatusMutation = trpc.erp.administration.setPeriodStatus.useMutation({
    onSuccess: async () => {
      toast.success("Accounting period status updated");
      await utils.erp.administration.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const settingsSaveMutation = trpc.erp.administration.saveSettings.useMutation({
    onSuccess: async res => {
      toast.success(res.updatedCount > 0 ? `Saved ${res.updatedCount} setting(s)` : "Settings were already up to date");
      await utils.erp.administration.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const taxRateCreateMutation = trpc.erp.administration.createTaxRate.useMutation({
    onSuccess: async () => {
      toast.success("Tax rate created");
      setNewTaxName("");
      setNewTaxPercentage("0");
      await utils.erp.administration.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const taxRateUpdateMutation = trpc.erp.administration.updateTaxRate.useMutation({
    onSuccess: async () => {
      toast.success("Tax rate updated");
      setEditingTaxRate(null);
      await utils.erp.administration.overview.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  useEffect(() => {
    if (!posOptions.data) return;
    setPosAccountId(current => current || String(posOptions.data.accounts[0]?.accountId ?? ""));
    setPosMethodId(current => current || String(posOptions.data.methods[0]?.paymentMethodId ?? ""));
  }, [posOptions.data]);
  const posStockMap = useMemo(() => {
    const map = new Map<string, number>();
    const whId = posActiveSession.data?.warehouseId;
    if (!posOptions.data || !whId) return map;
    for (const s of posOptions.data.stock) {
      if (s.warehouseId === whId) {
        map.set(`${s.productId}:${s.variantId ?? "base"}`, Number(s.quantityOnHand));
      }
    }
    return map;
  }, [posOptions.data, posActiveSession.data?.warehouseId]);
  const posCatalogEntries = useMemo(() => {
    if (!posOptions.data) return [];
    const term = posSearch.trim().toLowerCase();
    const list: Array<{ key: string; productId: number; variantId?: number; sku: string; barcode: string | null; label: string; unitId: number; unitSymbol: string; price: string; available: number }> = [];
    for (const p of posOptions.data.products) {
      const variants = posOptions.data.variants.filter(v => v.productId === p.id);
      if (variants.length > 0) {
        for (const v of variants) {
          list.push({
            key: `${p.id}:${v.variantId}`,
            productId: p.id,
            variantId: v.variantId,
            sku: v.variantSku,
            barcode: v.barcode ?? p.barcode ?? null,
            label: `${p.name} · ${v.variantName}`,
            unitId: p.unitId,
            unitSymbol: p.unitSymbol,
            price: v.sellingPrice,
            available: posStockMap.get(`${p.id}:${v.variantId}`) ?? 0,
          });
        }
      } else {
        list.push({
          key: `${p.id}:base`,
          productId: p.id,
          sku: p.sku,
          barcode: p.barcode ?? null,
          label: p.name,
          unitId: p.unitId,
          unitSymbol: p.unitSymbol,
          price: p.price,
          available: posStockMap.get(`${p.id}:base`) ?? 0,
        });
      }
    }
    if (!term) return list;
    return list.filter(item =>
      item.label.toLowerCase().includes(term)
      || item.sku.toLowerCase().includes(term)
      || (item.barcode?.toLowerCase().includes(term) ?? false),
    );
  }, [posOptions.data, posSearch, posStockMap]);
  const addPosCartItem = (entry: (typeof posCatalogEntries)[number]) => {
    setPosCart(prev => {
      const existing = prev.find(item => item.key === entry.key && item.unitId === entry.unitId);
      if (existing) {
        return prev.map(item => item.key === entry.key && item.unitId === entry.unitId
          ? { ...item, quantity: String(Number(item.quantity) + 1) }
          : item);
      }
      return [...prev, {
        key: entry.key,
        productId: entry.productId,
        variantId: entry.variantId,
        label: entry.label,
        unitId: entry.unitId,
        baseUnitId: entry.unitId,
        baseSymbol: entry.unitSymbol,
        quantity: "1",
      }];
    });
  };
  const posCartSummary = useMemo(() => {
    if (!posOptions.data) return { subtotalCents: 0n, discountCents: 0n, grandTotalCents: 0n, tenderedCents: 0n, paymentCents: 0n, changeCents: 0n, dueCents: 0n, lines: [] as Array<{ key: string; unitPrice: number; baseQty: number; lineTotalCents: bigint }> };
    let subtotalCents = 0n;
    const lines = posCart.map(item => {
      const prod = posOptions.data.products.find(p => p.id === item.productId);
      const variant = item.variantId ? posOptions.data.variants.find(v => v.variantId === item.variantId) : undefined;
      const conv = item.unitId === item.baseUnitId
        ? null
        : posOptions.data.conversions.find(c => c.productId === item.productId && c.fromUnitId === item.unitId && c.toUnitId === item.baseUnitId)
          ?? posOptions.data.conversions.find(c => c.productId === null && c.fromUnitId === item.unitId && c.toUnitId === item.baseUnitId);
      const factor = item.unitId === item.baseUnitId ? 1 : Number(conv?.conversionFactor ?? 0);
      const qty = Number(item.quantity);
      const baseQty = Number.isFinite(qty) && qty > 0 && factor > 0 ? qty * factor : 0;
      const unitPrice = Number(variant?.sellingPrice ?? prod?.price ?? 0);
      const lineTotalCents = BigInt(Math.round(baseQty * unitPrice * 100));
      subtotalCents += lineTotalCents;
      return { key: item.key, unitPrice, baseQty, lineTotalCents };
    });
    const discountCents = moneyToMinorUnits(posDiscount || "0.00") ?? 0n;
    const grandTotalCents = subtotalCents > discountCents ? subtotalCents - discountCents : 0n;
    const tenderedCents = posTendered.trim() === "" ? grandTotalCents : (moneyToMinorUnits(posTendered) ?? 0n);
    const paymentCents = tenderedCents > grandTotalCents ? grandTotalCents : tenderedCents;
    const changeCents = tenderedCents > grandTotalCents ? tenderedCents - grandTotalCents : 0n;
    const dueCents = grandTotalCents - paymentCents;
    return { subtotalCents, discountCents, grandTotalCents, tenderedCents, paymentCents, changeCents, dueCents, lines };
  }, [posCart, posOptions.data, posDiscount, posTendered]);
  const posDateValid = posOptions.data?.periods.some(p => p.startDate <= posSaleDate && p.endDate >= posSaleDate) ?? false;
  const submitPosCheckout = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!posActiveSession.data || posCart.length === 0 || !posDateValid) return;
    if (posCartSummary.grandTotalCents <= 0n || posCartSummary.discountCents >= posCartSummary.subtotalCents) return;
    if (!posCustomerId && posCartSummary.dueCents > 0n) return;
    const payStr = `${posCartSummary.paymentCents / 100n}.${String(posCartSummary.paymentCents % 100n).padStart(2, "0")}`;
    const discStr = `${posCartSummary.discountCents / 100n}.${String(posCartSummary.discountCents % 100n).padStart(2, "0")}`;
    posCheckoutMutation.mutate({
      sessionId: posActiveSession.data.sessionId,
      customerId: posCustomerId ? Number(posCustomerId) : undefined,
      saleDate: posSaleDate,
      discountAmount: discStr,
      paymentAmount: payStr,
      financialAccountId: posCartSummary.paymentCents > 0n && posAccountId ? Number(posAccountId) : undefined,
      paymentMethodId: posCartSummary.paymentCents > 0n && posMethodId ? Number(posMethodId) : undefined,
      referenceNumber: posReference.trim() || undefined,
      notes: posNotes.trim() || undefined,
      lines: posCart.map(item => ({
        productId: item.productId,
        variantId: item.variantId,
        unitId: item.unitId,
        quantity: Number(item.quantity),
      })),
    });
  };
  useEffect(() => {
    setInvPageNum(1);
    setVariantsPageNum(1);
    setContactsPageNum(1);
    setSalesPageNum(1);
    setPosSessionsPageNum(1);
    setPurchasesPageNum(1);
    setExpensesPageNum(1);
    setDayBookPageNum(1);
    setTransfersPageNum(1);
    setCapitalPageNum(1);
    setDaybookEntriesPageNum(1);
    setRegisterSessionsPageNum(1);
    setJournalsPageNum(1);
    setTrialBalancePageNum(1);
    setUsersPageNum(1);
  }, [search, location]);
  useEffect(() => { setMobileNav(false); setSearch(""); }, [location]);
  useEffect(() => {
    if (!returningDocument) {
      setReturnLinesDraft([]);
      return;
    }
    if (returningDocument.type === "sale" && saleReturnableItems.data) {
      setReturnLinesDraft(saleReturnableItems.data
        .filter(item => Number(item.remainingQuantity) > 0)
        .map(item => ({
          itemId: item.saleItemId,
          label: `${item.sku} · ${item.productName}`,
          remaining: item.remainingQuantity,
          unitPrice: item.unitPrice,
          quantity: item.remainingQuantity,
          restock: true,
        })));
    } else if (returningDocument.type === "purchase" && purchaseReturnableItems.data) {
      setReturnLinesDraft(purchaseReturnableItems.data
        .filter(item => Number(item.remainingQuantity) > 0)
        .map(item => ({
          itemId: item.purchaseItemId,
          label: `${item.sku} · ${item.productName}`,
          remaining: item.remainingQuantity,
          unitPrice: item.unitCost,
          quantity: item.remainingQuantity,
          restock: false,
        })));
    }
  }, [returningDocument, saleReturnableItems.data, purchaseReturnableItems.data]);
  useEffect(() => {
    if (!administration.data) return;
    setManagedUserRoleId(current => current || String(administration.data.roles.find(role => role.status && !role.deletedAt)?.roleId ?? ""));
    setManagedUserBranchId(current => current || String(administration.data.branches.find(branch => branch.status && branch.isDefault)?.id
      ?? administration.data.branches.find(branch => branch.status)?.id
      ?? ""));
    setSelectedRoleId(current => current || String(administration.data.roles[0]?.roleId ?? ""));
    setPeriodFiscalYearFilter(current => current || String(administration.data.fiscalYears[0]?.fiscalYearId ?? ""));
  }, [administration.data]);
  useEffect(() => {
    if (!administration.data || !selectedRoleId) return;
    const role = administration.data.roles.find(r => String(r.roleId) === selectedRoleId);
    if (!role) return;
    setEditRoleName(role.roleName);
    setEditRoleDescription(role.description ?? "");
    setEditRoleStatus(Boolean(role.status));
    setRolePermIds(
      administration.data.rolePermissions
        .filter(rp => String(rp.roleId) === selectedRoleId)
        .map(rp => rp.permissionId),
    );
  }, [administration.data, selectedRoleId]);
  useEffect(() => {
    if (!administration.data) return;
    const branchIdNum = settingsBranchScope ? Number(settingsBranchScope) : null;
    const nextDraft: Record<string, string> = {};
    const settingKeys = [
      "company.name",
      "company.tax_number",
      "company.currency",
      "company.phone",
      "company.address",
      "pos.receipt_footer",
      "inventory.default_min_stock",
      "expenses.require_approval",
    ];
    for (const key of settingKeys) {
      const exact = administration.data.settings.find(s => s.settingKey === key && s.branchId === branchIdNum);
      const fallback = branchIdNum !== null
        ? administration.data.settings.find(s => s.settingKey === key && s.branchId === null)
        : undefined;
      nextDraft[key] = exact?.settingValue ?? fallback?.settingValue ?? "";
    }
    setSettingValuesDraft(nextDraft);
  }, [administration.data, settingsBranchScope]);
  const permissionsByModule = useMemo(() => {
    const groups = new Map<string, Array<{ permissionId: number; permissionName: string; actionName: string; description: string | null }>>();
    for (const perm of administration.data?.permissions ?? []) {
      const list = groups.get(perm.moduleName) ?? [];
      list.push(perm);
      groups.set(perm.moduleName, list);
    }
    return Array.from(groups.entries());
  }, [administration.data?.permissions]);
  const activeEditingUser = useMemo(
    () => (editingUserAccess ? (administrationUsers.data?.items ?? []).find(u => u.id === editingUserAccess.userId) ?? null : null),
    [editingUserAccess, administrationUsers.data],
  );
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
  const anyLoading = active === "inventory" ? inventoryPage.isLoading
    : active === "sales" ? salesPage.isLoading
      : active === "purchases" ? purchasesPage.isLoading
        : active === "contacts" ? contactsPage.isLoading
          : active === "expenses" ? expensesPage.isLoading
            : active === "day-book" ? dayBookPage.isLoading
              : active === "accounting" ? journalsPage.isLoading || trialBalancePage.isLoading
                : active === "administration" ? administration.isLoading || administrationUsers.isLoading
                  : summary.isLoading;
  const currentError = active === "inventory" ? inventoryPage.error
    : active === "sales" ? salesPage.error
      : active === "purchases" ? purchasesPage.error
        : active === "contacts" ? contactsPage.error
          : active === "expenses" ? expensesPage.error
            : active === "day-book" ? dayBookPage.error
              : active === "accounting" ? journalsPage.error ?? trialBalancePage.error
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
  const cancelPending = saleCancel.isPending || purchaseCancel.isPending;
  const activeCancelPeriods = cancellingDocument?.type === "sale" ? salesCancelOptions.data?.periods : purchaseCancelOptions.data?.periods;
  const cancelDateValid = cancellingDocument?.status === "DRAFT"
    || (activeCancelPeriods?.some(period => period.startDate <= cancelDate && period.endDate >= cancelDate) ?? false);
  const cancelError = cancellingDocument?.type === "sale" ? saleCancel.error : purchaseCancel.error;
  const submitCancel = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancellingDocument || !cancelReason.trim() || !cancelDateValid) return;
    if (cancellingDocument.type === "sale") {
      saleCancel.mutate({ saleId: cancellingDocument.id, cancelDate, reason: cancelReason.trim() });
    } else {
      purchaseCancel.mutate({ purchaseId: cancellingDocument.id, cancelDate, reason: cancelReason.trim() });
    }
  };
  const returnPending = saleReturnCreate.isPending || purchaseReturnCreate.isPending;
  const activeReturnPeriods = returningDocument?.type === "sale" ? salesReturnOptions.data?.periods : purchaseReturnOptions.data?.periods;
  const returnDateValid = activeReturnPeriods?.some(period => period.startDate <= returnDate && period.endDate >= returnDate) ?? false;
  const returnError = returningDocument?.type === "sale" ? saleReturnCreate.error : purchaseReturnCreate.error;
  const selectedReturnLines = returnLinesDraft.filter(line => {
    const qty = Number(line.quantity);
    return Number.isFinite(qty) && qty > 0;
  });
  const submitReturn = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!returningDocument || !returnReason.trim() || !returnDateValid || selectedReturnLines.length === 0) return;
    if (returningDocument.type === "sale") {
      saleReturnCreate.mutate({
        saleId: returningDocument.id,
        returnDate,
        reason: returnReason.trim(),
        lines: selectedReturnLines.map(line => ({
          saleItemId: line.itemId,
          quantity: line.quantity.trim(),
          restock: line.restock,
        })),
      });
    } else {
      purchaseReturnCreate.mutate({
        purchaseId: returningDocument.id,
        returnDate,
        reason: returnReason.trim(),
        lines: selectedReturnLines.map(line => ({
          purchaseItemId: line.itemId,
          quantity: line.quantity.trim(),
        })),
      });
    }
  };
  const refundPending = saleRefundCreate.isPending || purchaseRefundCreate.isPending;
  const activeRefundOptions = refundTarget?.type === "sale" ? salesRefundOptions.data : purchaseRefundOptions.data;
  const refundDateValid = activeRefundOptions?.periods.some(period => period.startDate <= refundDate && period.endDate >= refundDate) ?? false;
  const refundAmountCents = moneyToMinorUnits(refundAmount);
  const refundMaxCents = refundTarget ? moneyToMinorUnits(refundTarget.availableRefund) : null;
  const refundAmountValid = refundAmountCents !== null && refundAmountCents > 0n && refundMaxCents !== null && refundAmountCents <= refundMaxCents;
  const refundError = refundTarget?.type === "sale" ? saleRefundCreate.error : purchaseRefundCreate.error;
  const submitRefund = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!refundTarget || !refundAccountId || !refundMethodId || !refundAmountValid || !refundDateValid) return;
    const base = {
      amount: refundAmount,
      refundDate,
      financialAccountId: Number(refundAccountId),
      paymentMethodId: Number(refundMethodId),
      referenceNumber: refundReference.trim() || undefined,
    };
    if (refundTarget.type === "sale") {
      saleRefundCreate.mutate({ ...base, returnId: refundTarget.returnId });
    } else {
      purchaseRefundCreate.mutate({ ...base, purchaseReturnId: refundTarget.returnId });
    }
  };
  const noteApplyPending = creditNoteApply.isPending || debitNoteApply.isPending;
  const noteApplyError = noteTarget?.type === "credit" ? creditNoteApply.error : debitNoteApply.error;
  const eligibleNoteInvoices = useMemo(() => {
    if (!noteTarget) return [];
    const requiredCents = moneyToMinorUnits(noteTarget.availableAmount) ?? 0n;
    if (noteTarget.type === "credit") {
      return (salesPage.data?.items ?? []).filter(row =>
        row.saleStatus === "FINALIZED"
        && row.customerId === noteTarget.contactId
        && row.saleId !== noteTarget.sourceDocumentId
        && (moneyToMinorUnits(row.dueAmount) ?? 0n) >= requiredCents,
      ).map(row => ({ id: row.saleId, number: row.invoiceNumber, due: row.dueAmount }));
    }
    return (purchasesPage.data?.items ?? []).filter(row =>
      row.purchaseStatus === "FINALIZED"
      && row.supplierId === noteTarget.contactId
      && row.purchaseId !== noteTarget.sourceDocumentId
      && (moneyToMinorUnits(row.dueAmount) ?? 0n) >= requiredCents,
    ).map(row => ({ id: row.purchaseId, number: row.invoiceNumber, due: row.dueAmount }));
  }, [noteTarget, salesPage.data, purchasesPage.data]);
  const submitNoteApply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!noteTarget || !noteTargetInvoiceId) return;
    if (noteTarget.type === "credit") {
      creditNoteApply.mutate({ creditNoteId: noteTarget.noteId, targetSaleId: Number(noteTargetInvoiceId) });
    } else {
      debitNoteApply.mutate({ debitNoteId: noteTarget.noteId, targetPurchaseId: Number(noteTargetInvoiceId) });
    }
  };
  const expenseActionPending = expenseApprove.isPending || expenseReject.isPending || expenseCancel.isPending;
  const expenseActionNeedsDate = expenseActionTarget?.mode === "approve"
    || (expenseActionTarget?.mode === "cancel" && expenseActionTarget.approvalStatus === "APPROVED");
  const expenseActionDateValid = !expenseActionNeedsDate
    || (expenseApprovalOptions.data?.periods.some(period => period.startDate <= expenseActionDate && period.endDate >= expenseActionDate) ?? false);
  const expenseActionError = expenseActionTarget?.mode === "approve"
    ? expenseApprove.error
    : expenseActionTarget?.mode === "reject"
      ? expenseReject.error
      : expenseCancel.error;
  const submitExpenseAction = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!expenseActionTarget || !expenseActionDateValid) return;
    if (expenseActionTarget.mode === "approve") {
      expenseApprove.mutate({ expenseId: expenseActionTarget.expenseId, postingDate: expenseActionDate });
    } else if (expenseActionTarget.mode === "reject") {
      if (!expenseActionReason.trim()) return;
      expenseReject.mutate({ expenseId: expenseActionTarget.expenseId, reason: expenseActionReason.trim() });
    } else {
      if (!expenseActionReason.trim()) return;
      expenseCancel.mutate({ expenseId: expenseActionTarget.expenseId, cancelDate: expenseActionDate, reason: expenseActionReason.trim() });
    }
  };
  const expensePayAmountCents = moneyToMinorUnits(expensePayAmount);
  const expensePayDueCents = expensePayTarget ? moneyToMinorUnits(expensePayTarget.dueAmount) : null;
  const expensePayAmountValid = expensePayAmountCents !== null
    && expensePayAmountCents > 0n
    && expensePayDueCents !== null
    && expensePayAmountCents <= expensePayDueCents;
  const expensePayDateValid = expensePaymentOptions.data?.periods.some(period =>
    period.startDate <= expensePayDate && period.endDate >= expensePayDate,
  ) ?? false;
  const submitExpensePay = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!expensePayTarget || !expensePayAccountId || !expensePayMethodId || !expensePayAmountValid || !expensePayDateValid) return;
    expensePay.mutate({
      expenseId: expensePayTarget.expenseId,
      amount: expensePayAmount,
      paymentDate: expensePayDate,
      financialAccountId: Number(expensePayAccountId),
      paymentMethodId: Number(expensePayMethodId),
      referenceNumber: expensePayReference.trim() || undefined,
    });
  };
  const selectedTransferFrom = accountTransferOptions.data?.accounts.find(a => String(a.accountId) === transferFromId);
  const transferAmountCents = moneyToMinorUnits(transferAmount);
  const transferFromBalanceCents = selectedTransferFrom ? moneyToMinorUnits(selectedTransferFrom.currentBalance) : null;
  const transferAmountValid = transferAmountCents !== null
    && transferAmountCents > 0n
    && transferFromBalanceCents !== null
    && transferAmountCents <= transferFromBalanceCents;
  const transferDateValid = accountTransferOptions.data?.periods.some(period =>
    period.startDate <= transferDate && period.endDate >= transferDate,
  ) ?? false;
  const transferAccountsValid = Boolean(transferFromId && transferToId && transferFromId !== transferToId);
  const submitAccountTransfer = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!transferAccountsValid || !transferAmountValid || !transferDateValid) return;
    accountTransferCreate.mutate({
      fromAccountId: Number(transferFromId),
      toAccountId: Number(transferToId),
      amount: transferAmount,
      transferDate,
      referenceNumber: transferReference.trim() || undefined,
      description: transferDescription.trim() || undefined,
    });
  };
  const cancelTransferDateValid = accountTransferOptions.data?.periods.some(period =>
    period.startDate <= cancelTransferDate && period.endDate >= cancelTransferDate,
  ) ?? false;
  const submitCancelTransfer = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancelTransferTarget || !cancelTransferReason.trim() || !cancelTransferDateValid) return;
    accountTransferCancel.mutate({
      transferId: cancelTransferTarget.transferId,
      cancelDate: cancelTransferDate,
      reason: cancelTransferReason.trim(),
    });
  };
  const selectedCapitalAccount = capitalOptions.data?.accounts.find(a => String(a.accountId) === capitalAccountId);
  const capitalAmountCents = moneyToMinorUnits(capitalAmount);
  const capitalAccountBalanceCents = selectedCapitalAccount ? moneyToMinorUnits(selectedCapitalAccount.currentBalance) : null;
  const capitalAmountValid = capitalAmountCents !== null
    && capitalAmountCents > 0n
    && (capitalModalType !== "DRAWING" || (capitalAccountBalanceCents !== null && capitalAmountCents <= capitalAccountBalanceCents));
  const capitalDateValid = capitalOptions.data?.periods.some(period =>
    period.startDate <= capitalDate && period.endDate >= capitalDate,
  ) ?? false;
  const submitCapitalEntry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!capitalModalType || !capitalAccountId || !capitalEquityId || !capitalAmountValid || !capitalDateValid) return;
    capitalPost.mutate({
      entryType: capitalModalType,
      financialAccountId: Number(capitalAccountId),
      equityAccountId: Number(capitalEquityId),
      amount: capitalAmount,
      entryDate: capitalDate,
      referenceNumber: capitalReference.trim() || undefined,
      description: capitalDescription.trim() || undefined,
    });
  };
  const cancelCapitalDateValid = capitalOptions.data?.periods.some(period =>
    period.startDate <= cancelCapitalDate && period.endDate >= cancelCapitalDate,
  ) ?? false;
  const submitCancelCapital = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancelCapitalTarget || !cancelCapitalReason.trim() || !cancelCapitalDateValid) return;
    capitalCancel.mutate({
      entryId: cancelCapitalTarget.entryId,
      cancelDate: cancelCapitalDate,
      reason: cancelCapitalReason.trim(),
    });
  };
  const selectedDaybookAccount = daybookEntryOptions.data?.accounts.find(a => String(a.accountId) === entryAccountId);
  const entryAmountCents = moneyToMinorUnits(entryAmount);
  const entryAccountBalanceCents = selectedDaybookAccount ? moneyToMinorUnits(selectedDaybookAccount.currentBalance) : null;
  const entryAmountValid = entryAmountCents !== null
    && entryAmountCents > 0n
    && (entryModalType !== "PAYMENT" || (entryAccountBalanceCents !== null && entryAmountCents <= entryAccountBalanceCents));
  const entryDateValid = daybookEntryOptions.data?.periods.some(period =>
    period.startDate <= entryDate && period.endDate >= entryDate,
  ) ?? false;
  const entryOffsetOptions = useMemo(
    () => (daybookEntryOptions.data?.glAccounts ?? []).filter(gl => gl.accountId !== selectedDaybookAccount?.glAccountId),
    [daybookEntryOptions.data?.glAccounts, selectedDaybookAccount?.glAccountId],
  );
  const submitDaybookEntry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!entryModalType || !entryAccountId || !entryOffsetGlId || !entryDescription.trim() || !entryAmountValid || !entryDateValid) return;
    daybookEntryPost.mutate({
      entryType: entryModalType,
      financialAccountId: Number(entryAccountId),
      offsetAccountId: Number(entryOffsetGlId),
      contactId: entryContactId ? Number(entryContactId) : undefined,
      amount: entryAmount,
      entryDate,
      referenceNumber: entryReference.trim() || undefined,
      description: entryDescription.trim(),
    });
  };
  const cancelEntryDateValid = daybookEntryOptions.data?.periods.some(period =>
    period.startDate <= cancelEntryDate && period.endDate >= cancelEntryDate,
  ) ?? false;
  const submitCancelEntry = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancelEntryTarget || !cancelEntryReason.trim() || !cancelEntryDateValid) return;
    daybookEntryCancel.mutate({
      entryId: cancelEntryTarget.entryId,
      cancelDate: cancelEntryDate,
      reason: cancelEntryReason.trim(),
    });
  };
  const openingBalanceValid = moneyToMinorUnits(registerOpeningBalance) !== null;
  const submitOpenRegister = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!registerAccountId || !openingBalanceValid) return;
    registerOpenMutation.mutate({
      financialAccountId: Number(registerAccountId),
      openingBalance: registerOpeningBalance,
    });
  };
  const closingBalanceCents = moneyToMinorUnits(registerClosingBalance);
  const closingBalanceValid = closingBalanceCents !== null;
  const registerCloseVariance = closeRegisterTarget && closingBalanceCents !== null
    ? closingBalanceCents - (moneyToMinorUnits(closeRegisterTarget.expectedBalance) ?? 0n)
    : null;
  const submitCloseRegister = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!closeRegisterTarget || !closingBalanceValid) return;
    registerCloseMutation.mutate({
      registerId: closeRegisterTarget.registerId,
      closingBalance: registerClosingBalance,
      forceClose: registerForceClose,
      notes: registerCloseNotes.trim() || undefined,
    });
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
  const submitUserProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingUserProfile) return;
    managedUserProfileUpdate.mutate({
      userId: editingUserProfile.userId,
      name: editingUserProfile.name.trim(),
      email: editingUserProfile.email.trim(),
    });
  };
  const submitUserPasswordReset = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!resettingUserPassword) return;
    managedUserPasswordReset.mutate({
      userId: resettingUserPassword.userId,
      newPassword: resettingUserPassword.newPassword,
    });
  };
  const submitRoleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newRoleName.trim()) return;
    roleCreateMutation.mutate({
      roleName: newRoleName.trim(),
      description: newRoleDescription.trim() || undefined,
    });
  };
  const submitRoleUpdate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedRoleId || !editRoleName.trim()) return;
    roleUpdateMutation.mutate({
      roleId: Number(selectedRoleId),
      roleName: editRoleName.trim(),
      description: editRoleDescription.trim() || undefined,
      status: editRoleStatus,
    });
  };
  const submitBranchCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newBranchCode.trim() || !newBranchName.trim()) return;
    branchCreateMutation.mutate({
      branchCode: newBranchCode.trim(),
      branchName: newBranchName.trim(),
      address: newBranchAddress.trim() || undefined,
      phone: newBranchPhone.trim() || undefined,
      isDefault: newBranchDefault,
      initializeDefaults: newBranchInitDefaults,
    });
  };
  const submitBranchUpdate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingBranch) return;
    branchUpdateMutation.mutate({
      branchId: editingBranch.branchId,
      branchCode: editingBranch.branchCode.trim(),
      branchName: editingBranch.branchName.trim(),
      address: editingBranch.address.trim() || undefined,
      phone: editingBranch.phone.trim() || undefined,
      status: editingBranch.status,
      isDefault: editingBranch.isDefault,
    });
  };
  const submitSettingsBatch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const branchId = settingsBranchScope ? Number(settingsBranchScope) : null;
    settingsSaveMutation.mutate({
      branchId,
      items: [
        { settingKey: "company.name", settingValue: settingValuesDraft["company.name"] ?? "", settingGroup: "company" },
        { settingKey: "company.tax_number", settingValue: settingValuesDraft["company.tax_number"] ?? "", settingGroup: "company" },
        { settingKey: "company.currency", settingValue: settingValuesDraft["company.currency"] ?? "USD", settingGroup: "localization" },
        { settingKey: "company.phone", settingValue: settingValuesDraft["company.phone"] ?? "", settingGroup: "company" },
        { settingKey: "company.address", settingValue: settingValuesDraft["company.address"] ?? "", settingGroup: "company" },
        { settingKey: "pos.receipt_footer", settingValue: settingValuesDraft["pos.receipt_footer"] ?? "", settingGroup: "pos" },
        { settingKey: "inventory.default_min_stock", settingValue: settingValuesDraft["inventory.default_min_stock"] ?? "0", settingGroup: "inventory" },
        { settingKey: "expenses.require_approval", settingValue: settingValuesDraft["expenses.require_approval"] ?? "true", settingGroup: "workflow" },
      ],
    });
  };
  const submitCustomSetting = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!customSettingKey.trim()) return;
    settingsSaveMutation.mutate({
      branchId: settingsBranchScope ? Number(settingsBranchScope) : null,
      items: [{
        settingKey: customSettingKey.trim(),
        settingValue: customSettingValue.trim(),
        settingGroup: customSettingGroup.trim() || "general",
      }],
    }, {
      onSuccess: () => {
        setCustomSettingKey("");
        setCustomSettingValue("");
      },
    });
  };
  const submitTaxRateCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newTaxName.trim()) return;
    taxRateCreateMutation.mutate({
      taxName: newTaxName.trim(),
      taxPercentage: Number(newTaxPercentage),
      taxType: newTaxType,
    });
  };
  const submitTaxRateUpdate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingTaxRate) return;
    taxRateUpdateMutation.mutate({
      taxId: editingTaxRate.taxId,
      taxName: editingTaxRate.taxName.trim(),
      taxPercentage: Number(editingTaxRate.taxPercentage),
      taxType: editingTaxRate.taxType,
      status: editingTaxRate.status,
    });
  };

  const submitVariantCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!variantProductId || !variantSku.trim()) return;
    variantCreate.mutate({
      productId: Number(variantProductId),
      variantName: variantName.trim() || undefined,
      sizeLabel: variantSize.trim() || undefined,
      colorLabel: variantColor.trim() || undefined,
      variantSku: variantSku.trim(),
      barcode: variantBarcode.trim() || undefined,
      purchasePrice: Number(variantPurchasePrice),
      sellingPrice: Number(variantSellingPrice),
    });
  };
  const submitVariantUpdate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingVariant) return;
    variantUpdate.mutate({
      variantId: editingVariant.variantId,
      variantName: editingVariant.variantName.trim() || undefined,
      sizeLabel: editingVariant.sizeLabel.trim(),
      colorLabel: editingVariant.colorLabel.trim(),
      purchasePrice: Number(editingVariant.purchasePrice),
      sellingPrice: Number(editingVariant.sellingPrice),
      status: editingVariant.status,
    });
  };
  const submitConversionCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!convFromUnitId || !convToUnitId || !convFactor.trim()) return;
    conversionCreate.mutate({
      productId: convProductId ? Number(convProductId) : undefined,
      fromUnitId: Number(convFromUnitId),
      toUnitId: Number(convToUnitId),
      conversionFactor: convFactor.trim(),
    });
  };
  const activeDraftCatalog = active === "sales" ? saleOptions.data : purchaseOptions.data;
  const resolveDraftLinePreview = (line: DocumentLineDraft) => {
    if (!activeDraftCatalog || !line.productId) return null;
    const product = activeDraftCatalog.products.find(p => String(p.id) === line.productId);
    if (!product) return null;
    const variant = line.variantId ? activeDraftCatalog.variants.find(v => String(v.variantId) === line.variantId) : undefined;
    const unitId = line.unitId ? Number(line.unitId) : product.unitId;
    const conv = unitId === product.unitId
      ? null
      : activeDraftCatalog.conversions.find(c => c.productId === product.id && c.fromUnitId === unitId && c.toUnitId === product.unitId)
        ?? activeDraftCatalog.conversions.find(c => c.productId === null && c.fromUnitId === unitId && c.toUnitId === product.unitId);
    const factor = unitId === product.unitId ? 1 : Number(conv?.conversionFactor ?? 0);
    const qty = Number(line.quantity);
    const baseQty = Number.isFinite(qty) && qty > 0 && factor > 0 ? qty * factor : 0;
    const unitPrice = active === "sales"
      ? Number(variant?.sellingPrice ?? product.price)
      : Number(variant?.purchasePrice ?? product.cost);
    return { factor, baseQty, baseSymbol: product.unitSymbol, lineTotal: baseQty * unitPrice };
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
        customerId: draftPartyId ? Number(draftPartyId) : undefined,
        lines: draftLines.map(line => ({
          productId: Number(line.productId),
          variantId: line.variantId ? Number(line.variantId) : undefined,
          unitId: line.unitId ? Number(line.unitId) : undefined,
          quantity: Number(line.quantity),
        })),
      });
    } else if (active === "purchases") {
      purchaseCreate.mutate({
        supplierId: Number(draftPartyId),
        lines: draftLines.map(line => ({
          productId: Number(line.productId),
          variantId: line.variantId ? Number(line.variantId) : undefined,
          unitId: line.unitId ? Number(line.unitId) : undefined,
          quantity: Number(line.quantity),
        })),
      });
    } else if (active === "expenses") {
      expenseCreate.mutate({
        categoryId: Number(data.get("categoryId")),
        expenseDate: String(data.get("expenseDate")),
        description: String(data.get("description") ?? ""),
        totalAmount: Number(data.get("totalAmount")),
        payeeContactId: Number(data.get("payeeContactId")) || undefined,
        referenceNumber: String(data.get("referenceNumber") ?? "") || undefined,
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
            {canCreate && <button className="button button-primary" onClick={() => {
              setDraftPartyId("");
              setDraftLines([emptyDocumentLine()]);
              setCreateOpen(true);
            }}><Plus size={17} />Add {info.singular}</button>}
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
            <>
              <section className="panel module-panel">
                <PanelTitle title="Product catalog" subtitle={`${inventoryPage.data?.total ?? 0} products · stock for the default branch`} />
                <DataTable headers={["SKU", "PRODUCT", "CATEGORY", "ON HAND", "MINIMUM", "SELLING PRICE", "ACTIONS"]} empty="No products found. Add your first product.">
                  {(inventoryPage.data?.items ?? []).map(row => <tr key={row.productId}>
                    <td className="strong-cell">{row.sku}</td><td><b>{row.productName}</b><small className="record-detail">{row.unitSymbol}{row.barcode ? ` · ${row.barcode}` : ""}</small></td>
                    <td>{row.categoryName}</td><td>{row.quantityOnHand} {row.unitSymbol} {Number(row.quantityOnHand) <= Number(row.minimumStock) && <StatusBadge status="Reorder" />}</td>
                    <td>{row.minimumStock}</td><td>{money(row.sellingPrice)}</td>
                    <td><button type="button" className="button button-secondary" onClick={() => {
                      setVariantProductId(String(row.productId));
                      setVariantName(""); setVariantSize(""); setVariantColor("");
                      setVariantSku(`${row.sku}-`);
                      setVariantBarcode("");
                      setVariantPurchasePrice(row.purchasePrice);
                      setVariantSellingPrice(row.sellingPrice);
                      variantCreate.reset();
                      setVariantModalOpen(true);
                    }}>Add variant</button></td>
                  </tr>)}
                </DataTable>
                {inventoryPage.data && <PaginationControls page={inventoryPage.data.page} pageSize={inventoryPage.data.pageSize} total={inventoryPage.data.total} totalPages={inventoryPage.data.totalPages} onPageChange={setInvPageNum} onPageSizeChange={s => { setPageSize(s); setInvPageNum(1); }} isFetching={inventoryPage.isFetching} />}
              </section>
              <section className="panel module-panel">
                <PanelTitle
                  title="Product variants (size / color)"
                  subtitle={`${inventoryVariants.data?.total ?? 0} variants tracked in stock`}
                  action={(inventoryPage.data?.items.length ?? 0) > 0
                    ? <button type="button" className="button button-primary" onClick={() => {
                      const first = inventoryPage.data!.items[0];
                      setVariantProductId(String(first.productId));
                      setVariantName(""); setVariantSize(""); setVariantColor("");
                      setVariantSku(`${first.sku}-`);
                      setVariantBarcode("");
                      setVariantPurchasePrice(first.purchasePrice);
                      setVariantSellingPrice(first.sellingPrice);
                      variantCreate.reset();
                      setVariantModalOpen(true);
                    }}><Plus size={16} />New variant</button>
                    : undefined}
                />
                <DataTable headers={["VARIANT SKU", "PRODUCT", "VARIANT", "SIZE", "COLOR", "ON HAND", "COST", "PRICE", "STATUS", "ACTIONS"]} empty="No product variants created yet.">
                  {(inventoryVariants.data?.items ?? []).map(row => <tr key={row.variantId}>
                    <td className="strong-cell">{row.variantSku}</td>
                    <td><b>{row.productName}</b><small className="record-detail">{row.productSku}</small></td>
                    <td>{row.variantName}</td>
                    <td>{row.sizeLabel || "—"}</td>
                    <td>{row.colorLabel || "—"}</td>
                    <td>{row.quantityOnHand} {row.unitSymbol}</td>
                    <td>{money(row.purchasePrice)}</td>
                    <td>{money(row.sellingPrice)}</td>
                    <td><StatusBadge status={row.status ? "Active" : "Inactive"} /></td>
                    <td><button type="button" className="button button-secondary" onClick={() => {
                      variantUpdate.reset();
                      setEditingVariant({
                        variantId: row.variantId,
                        productName: row.productName,
                        variantName: row.variantName,
                        sizeLabel: row.sizeLabel ?? "",
                        colorLabel: row.colorLabel ?? "",
                        purchasePrice: row.purchasePrice,
                        sellingPrice: row.sellingPrice,
                        status: Boolean(row.status),
                      });
                    }}>Edit</button></td>
                  </tr>)}
                </DataTable>
                {inventoryVariants.data && <PaginationControls page={inventoryVariants.data.page} pageSize={inventoryVariants.data.pageSize} total={inventoryVariants.data.total} totalPages={inventoryVariants.data.totalPages} onPageChange={setVariantsPageNum} isFetching={inventoryVariants.isFetching} />}
              </section>
              <section className="panel module-panel">
                <PanelTitle
                  title="Unit conversions (carton / dozen)"
                  subtitle="Convert pack units (e.g. Carton, Dozen, Box) into each product's base stock unit on sales and purchases."
                  action={(inventoryOptions.data?.units.length ?? 0) > 1
                    ? <button type="button" className="button button-primary" onClick={() => {
                      const unitsList = inventoryOptions.data!.units;
                      const carton = unitsList.find(u => u.symbol === "ctn") ?? unitsList[0];
                      const piece = unitsList.find(u => u.symbol === "pcs") ?? unitsList.find(u => u.id !== carton?.id);
                      setConvProductId("");
                      setConvFromUnitId(String(carton?.id ?? ""));
                      setConvToUnitId(String(piece?.id ?? ""));
                      setConvFactor("24");
                      conversionCreate.reset();
                      setConversionModalOpen(true);
                    }}><Plus size={16} />New conversion</button>
                    : undefined}
                />
                <DataTable headers={["SCOPE", "FROM UNIT", "FACTOR", "TO BASE UNIT", "ACTIONS"]} empty="No unit conversions configured.">
                  {(inventoryConversions.data ?? []).map(row => <tr key={row.conversionId}>
                    <td className="strong-cell">{row.productName ? `${row.productSku} · ${row.productName}` : "Global (all products)"}</td>
                    <td>{row.fromUnitName} ({row.fromUnitSymbol})</td>
                    <td>× {row.conversionFactor}</td>
                    <td>{row.toUnitName} ({row.toUnitSymbol})</td>
                    <td><button type="button" className="button button-secondary" disabled={conversionDeactivate.isPending} onClick={() => conversionDeactivate.mutate({ conversionId: row.conversionId })}>Remove</button></td>
                  </tr>)}
                </DataTable>
              </section>
            </>
          )}
          {signedIn && !anyLoading && !currentError && active === "contacts" && (
            <section className="panel module-panel">
              <PanelTitle title="Contacts" subtitle={`${contactsPage.data?.total ?? 0} customers and suppliers`} />
              <DataTable headers={["CODE", "NAME", "TYPE", "PHONE", "EMAIL", "CREDIT LIMIT"]} empty="No contacts found. Add a customer or supplier.">
                {(contactsPage.data?.items ?? []).map(row => <tr key={row.contactId}>
                  <td className="strong-cell">{row.contactCode}</td><td><b>{row.contactName}</b>{row.companyName && <small className="record-detail">{row.companyName}</small>}</td>
                  <td><StatusBadge status={row.contactType} /></td><td>{row.phone || "—"}</td><td>{row.email || "—"}</td><td>{row.creditLimit == null ? "—" : money(row.creditLimit)}</td>
                </tr>)}
              </DataTable>
              {contactsPage.data && <PaginationControls page={contactsPage.data.page} pageSize={contactsPage.data.pageSize} total={contactsPage.data.total} totalPages={contactsPage.data.totalPages} onPageChange={setContactsPageNum} onPageSizeChange={s => { setPageSize(s); setContactsPageNum(1); }} isFetching={contactsPage.isFetching} />}
            </section>
          )}
          {signedIn && !anyLoading && !currentError && active === "sales" && (
            <>
              <div className="panel module-panel p-3">
                <div className="flex flex-wrap gap-2" role="tablist" aria-label="Sales and POS views">
                  <button type="button" role="tab" aria-selected={salesTab === "invoices"} className={`button ${salesTab === "invoices" ? "button-primary" : "button-secondary"}`} onClick={() => setSalesTab("invoices")}>Invoices, Returns &amp; Credit Notes</button>
                  <button type="button" role="tab" aria-selected={salesTab === "pos"} className={`button ${salesTab === "pos" ? "button-primary" : "button-secondary"}`} onClick={() => setSalesTab("pos")}>POS Terminal &amp; Sessions</button>
                </div>
              </div>
              {salesTab === "pos" && (
                <>
                  {posOptions.error?.data?.code === "FORBIDDEN" && (
                    <div className="panel border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900" role="status">
                      <b>POS permission required</b>
                      <p>Your account can view sales records but does not have permission to operate the POS terminal.</p>
                    </div>
                  )}
                  {posOptions.data && !posActiveSession.data && (
                    <section className="panel module-panel">
                      <PanelTitle
                        title="Open POS terminal session"
                        subtitle="Open a cashier session linked to a warehouse before scanning items and checking out."
                        action={<button type="button" className="button button-primary" onClick={() => {
                          setPosWarehouseId(String(posOptions.data.warehouses[0]?.warehouseId ?? ""));
                          setPosOpeningCash("0.00");
                          posOpenSessionMutation.reset();
                          setPosOpenModal(true);
                        }}><Plus size={16} />Open POS session</button>}
                      />
                    </section>
                  )}
                  {posOptions.data && posActiveSession.data && (
                    <section className="panel module-panel">
                      <PanelTitle
                        title={`Active POS session #${posActiveSession.data.sessionId} · ${posActiveSession.data.warehouseName || "Warehouse"}`}
                        subtitle={`Opening cash: ${money(posActiveSession.data.openingCash)} · Expected drawer cash: ${money(posActiveSession.data.expectedCash)}`}
                        action={<div className="flex flex-wrap gap-2">
                          <button type="button" className="button button-secondary" onClick={() => { setPosCashAmount(""); setPosCashNotes(""); setPosCashModalType("CASH_IN"); }}>Cash in</button>
                          <button type="button" className="button button-secondary" onClick={() => { setPosCashAmount(""); setPosCashNotes(""); setPosCashModalType("CASH_OUT"); }}>Cash out</button>
                          <button type="button" className="button button-primary" onClick={() => {
                            setPosCloseTarget({
                              sessionId: posActiveSession.data!.sessionId,
                              expectedCash: posActiveSession.data!.expectedCash ?? posActiveSession.data!.openingCash,
                              openingCash: posActiveSession.data!.openingCash,
                              ownerId: posActiveSession.data!.userId,
                            });
                            setPosActualCash(posActiveSession.data!.expectedCash ?? posActiveSession.data!.openingCash);
                            setPosForceClose(false);
                            setPosCloseNotes("");
                          }}>Close session</button>
                        </div>}
                      />
                      {posOptions.data.periods.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Open a fiscal year and accounting period before completing POS checkouts.</p>}
                      <div className="grid gap-4 p-4 lg:grid-cols-12">
                        <div className="lg:col-span-7 space-y-3">
                          <label className="block">Search or scan barcode / SKU / name
                            <input
                              value={posSearch}
                              onChange={event => setPosSearch(event.target.value)}
                              onKeyDown={event => {
                                if (event.key === "Enter" && posSearch.trim()) {
                                  event.preventDefault();
                                  const exact = posCatalogEntries.find(item =>
                                    item.barcode?.toLowerCase() === posSearch.trim().toLowerCase()
                                    || item.sku.toLowerCase() === posSearch.trim().toLowerCase(),
                                  );
                                  if (exact) {
                                    addPosCartItem(exact);
                                    setPosSearch("");
                                  }
                                }
                              }}
                              placeholder="Type product name, SKU, or press Enter after scanning barcode…"
                            />
                          </label>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {posCatalogEntries.map(entry => (
                              <button
                                key={entry.key}
                                type="button"
                                className="rounded-lg border border-slate-200 p-3 text-left transition hover:border-blue-500 hover:bg-blue-50/40"
                                onClick={() => addPosCartItem(entry)}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <b className="text-sm text-slate-900">{entry.label}</b>
                                  <span className="text-sm font-semibold text-blue-700">{money(entry.price)}</span>
                                </div>
                                <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                                  <span>{entry.sku}{entry.barcode ? ` · ${entry.barcode}` : ""}</span>
                                  <span>Stock: {entry.available} {entry.unitSymbol}</span>
                                </div>
                              </button>
                            ))}
                            {posCatalogEntries.length === 0 && <p className="text-sm text-slate-500">No matching products found.</p>}
                          </div>
                        </div>
                        <form className="lg:col-span-5 rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3" onSubmit={submitPosCheckout}>
                          <div className="flex items-center justify-between">
                            <h3 className="text-base font-semibold text-slate-900">POS Cart ({posCart.length})</h3>
                            {posCart.length > 0 && <button type="button" className="text-xs text-red-700 underline" onClick={() => setPosCart([])}>Clear cart</button>}
                          </div>
                          {posCart.length === 0
                            ? <p className="py-6 text-center text-sm text-slate-500">Click any product on the left to add it to the cart.</p>
                            : <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                              {posCart.map((item, idx) => {
                                const prod = posOptions.data.products.find(p => p.id === item.productId);
                                const compatibleUnits = prod
                                  ? posOptions.data.units.filter(u =>
                                    u.id === prod.unitId
                                    || posOptions.data.conversions.some(c =>
                                      (c.productId === prod.id || c.productId === null) && c.fromUnitId === u.id && c.toUnitId === prod.unitId,
                                    ),
                                  )
                                  : [];
                                const summaryLine = posCartSummary.lines[idx];
                                return (
                                  <div key={`${item.key}-${item.unitId}`} className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <b className="text-xs text-slate-900">{item.label}</b>
                                      <button type="button" className="text-xs text-red-700" onClick={() => setPosCart(prev => prev.filter((_, i) => i !== idx))}>Remove</button>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                      <select value={item.unitId} onChange={event => setPosCart(prev => prev.map((c, i) => i === idx ? { ...c, unitId: Number(event.target.value) } : c))}>
                                        {compatibleUnits.map(u => <option value={u.id} key={u.id}>{u.name} ({u.symbol})</option>)}
                                      </select>
                                      <input type="number" step="0.001" min="0.001" value={item.quantity} onChange={event => setPosCart(prev => prev.map((c, i) => i === idx ? { ...c, quantity: event.target.value } : c))} required />
                                    </div>
                                    {summaryLine && <div className="flex justify-between text-xs text-slate-600">
                                      <span>{summaryLine.baseQty.toFixed(3)} {item.baseSymbol} × {money(summaryLine.unitPrice)}</span>
                                      <b>{money(Number(summaryLine.lineTotalCents) / 100)}</b>
                                    </div>}
                                  </div>
                                );
                              })}
                            </div>}
                          <div className="grid grid-cols-2 gap-2">
                            <label>Customer<select value={posCustomerId} onChange={event => setPosCustomerId(event.target.value)}>
                              <option value="">Walk-in customer</option>
                              {posOptions.data.customers.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
                            </select></label>
                            <label>Sale date<input type="date" value={posSaleDate} onChange={event => setPosSaleDate(event.target.value)} required /></label>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <label>Discount<input type="text" inputMode="decimal" value={posDiscount} onChange={event => setPosDiscount(event.target.value)} /></label>
                            <label>Tendered (blank = full)<input type="text" inputMode="decimal" value={posTendered} onChange={event => setPosTendered(event.target.value)} placeholder={money(Number(posCartSummary.grandTotalCents) / 100)} /></label>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <label>Account<select value={posAccountId} onChange={event => setPosAccountId(event.target.value)} required={posCartSummary.paymentCents > 0n}>
                              {posOptions.data.accounts.map(a => <option value={a.accountId} key={a.accountId}>{a.accountName}</option>)}
                            </select></label>
                            <label>Method<select value={posMethodId} onChange={event => setPosMethodId(event.target.value)} required={posCartSummary.paymentCents > 0n}>
                              {posOptions.data.methods.map(m => <option value={m.paymentMethodId} key={m.paymentMethodId}>{m.methodName}</option>)}
                            </select></label>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <label>Reference<input value={posReference} onChange={event => setPosReference(event.target.value)} maxLength={100} /></label>
                            <label>Notes<input value={posNotes} onChange={event => setPosNotes(event.target.value)} maxLength={500} /></label>
                          </div>
                          <div className="rounded-lg bg-white p-3 text-sm space-y-1 border border-slate-200">
                            <div className="flex justify-between"><span>Subtotal</span><b>{money(Number(posCartSummary.subtotalCents) / 100)}</b></div>
                            <div className="flex justify-between"><span>Total</span><b className="text-base text-blue-700">{money(Number(posCartSummary.grandTotalCents) / 100)}</b></div>
                            <div className="flex justify-between text-xs text-slate-600"><span>Applied payment</span><span>{money(Number(posCartSummary.paymentCents) / 100)}</span></div>
                            {posCartSummary.changeCents > 0n && <div className="flex justify-between text-xs font-semibold text-emerald-700"><span>Change due</span><span>{money(Number(posCartSummary.changeCents) / 100)}</span></div>}
                            {posCartSummary.dueCents > 0n && <div className="flex justify-between text-xs font-semibold text-amber-700"><span>Remaining credit due</span><span>{money(Number(posCartSummary.dueCents) / 100)}</span></div>}
                          </div>
                          {!posCustomerId && posCartSummary.dueCents > 0n && <p className="text-xs text-red-700" role="alert">Walk-in POS sales must be paid in full.</p>}
                          {!posDateValid && <p className="text-xs text-amber-800" role="status">Choose a date in an open accounting period.</p>}
                          {posCheckoutMutation.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" role="alert">{posCheckoutMutation.error.message}</p>}
                          <button
                            type="submit"
                            className="button button-primary w-full"
                            disabled={posCheckoutMutation.isPending || posCart.length === 0 || !posDateValid || posCartSummary.grandTotalCents <= 0n || (!posCustomerId && posCartSummary.dueCents > 0n)}
                          >
                            {posCheckoutMutation.isPending ? "Completing checkout…" : "Complete POS checkout"}
                          </button>
                        </form>
                      </div>
                      <PanelTitle title="Current session transactions" subtitle={`${posActiveSession.data.transactions.length} drawer / sale events`} />
                      <DataTable headers={["DATE", "TYPE", "INVOICE", "AMOUNT", "NOTES"]} empty="No transactions in this POS session yet.">
                        {posActiveSession.data.transactions.map(txRow => <tr key={txRow.transactionId}>
                          <td>{dateText(txRow.transactionDate)}</td>
                          <td><StatusBadge status={txRow.transactionType} /></td>
                          <td className="strong-cell">{txRow.invoiceNumber || "—"}</td>
                          <td>{money(txRow.amount)}</td>
                          <td>{txRow.notes || "—"}</td>
                        </tr>)}
                      </DataTable>
                    </section>
                  )}
                  <section className="panel module-panel">
                    <PanelTitle title="POS sessions" subtitle={`${posSessionsPage.data?.total ?? 0} POS shifts recorded`} />
                    <DataTable headers={["SESSION", "CASHIER", "WAREHOUSE", "OPENED", "OPENING", "EXPECTED", "ACTUAL", "DIFF", "SALES", "STATUS", "ACTIONS"]} empty="No POS sessions opened yet.">
                      {(posSessionsPage.data?.items ?? []).map(row => <tr key={row.sessionId}>
                        <td className="strong-cell">POS-{row.sessionId}</td>
                        <td>{row.userName || row.userEmail || `User #${row.userId}`}</td>
                        <td>{row.warehouseName || "—"}</td>
                        <td>{dateText(row.openedAt)}</td>
                        <td>{money(row.openingCash)}</td>
                        <td>{row.expectedCash == null ? "—" : money(row.expectedCash)}</td>
                        <td>{row.actualCash == null ? "—" : money(row.actualCash)}</td>
                        <td>{row.cashDifference == null ? "—" : money(row.cashDifference)}</td>
                        <td>{row.saleCount} ({money(row.salesTotal)})</td>
                        <td><StatusBadge status={row.sessionStatus} /></td>
                        <td>{row.sessionStatus === "OPEN" && posOptions.data
                          ? <button type="button" className="button button-secondary" onClick={() => {
                            const mustForce = row.userId !== me.data?.id && me.data?.role !== "admin";
                            setPosCloseTarget({
                              sessionId: row.sessionId,
                              expectedCash: row.expectedCash ?? row.openingCash,
                              openingCash: row.openingCash,
                              ownerId: row.userId,
                            });
                            setPosActualCash(row.expectedCash ?? row.openingCash);
                            setPosForceClose(mustForce);
                            setPosCloseNotes("");
                          }}>{row.userId !== me.data?.id && me.data?.role !== "admin" ? "Force close" : "Close"}</button>
                          : "—"}</td>
                      </tr>)}
                    </DataTable>
                    {posSessionsPage.data && <PaginationControls page={posSessionsPage.data.page} pageSize={posSessionsPage.data.pageSize} total={posSessionsPage.data.total} totalPages={posSessionsPage.data.totalPages} onPageChange={setPosSessionsPageNum} onPageSizeChange={s => { setPageSize(s); setPosSessionsPageNum(1); }} isFetching={posSessionsPage.isFetching} />}
                  </section>
                </>
              )}
              {salesTab === "invoices" && (
                <>
                  <section className="panel module-panel">
                <PanelTitle title="Sales invoices" subtitle="Drafts do not change stock or accounting. Finalized invoices support cancellations, returns, refunds, and credit notes." />
                {salesPaymentOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot receive payments.</p>}
                {salesPaymentOptions.isError && salesPaymentOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Payment options unavailable: {salesPaymentOptions.error.message}</p>}
                {salesFinalizationOptions.isLoading && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Loading finalization options…</p>}
                {salesFinalizationOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot finalize sales.</p>}
                {salesFinalizationOptions.isError && salesFinalizationOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Finalization options unavailable: {salesFinalizationOptions.error.message}</p>}
                {salesFinalizationOptions.data?.periods.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Open a fiscal year and accounting period before finalizing sales invoices.</p>}
                <DataTable headers={["INVOICE", "CUSTOMER", "DATE", "TOTAL", "PAID", "DUE", "STATUS", "ACTIONS"]} empty="No sales invoices found.">
                  {(salesPage.data?.items ?? []).map(row => <tr key={row.saleId}>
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
                      {row.saleStatus === "DRAFT" && salesCancelOptions.data
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setCancelDate(localDateInput());
                          setCancelReason("");
                          setCancellingDocument({ type: "sale", id: row.saleId, invoiceNumber: row.invoiceNumber, contactName: row.customerName || "Walk-in customer", status: row.saleStatus });
                          saleCancel.reset();
                          purchaseCancel.reset();
                        }}>Cancel</button>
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
                      {row.saleStatus === "FINALIZED" && salesReturnOptions.data?.periods.length
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setReturnDate(localDateInput());
                          setReturnReason("");
                          setReturningDocument({ type: "sale", id: row.saleId, invoiceNumber: row.invoiceNumber, contactName: row.customerName || "Walk-in customer" });
                          saleReturnCreate.reset();
                          purchaseReturnCreate.reset();
                        }}>Return</button>
                        : null}
                      {row.saleStatus === "FINALIZED" && Number(row.paidAmount) === 0 && salesCancelOptions.data?.periods.length
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setCancelDate(localDateInput());
                          setCancelReason("");
                          setCancellingDocument({ type: "sale", id: row.saleId, invoiceNumber: row.invoiceNumber, contactName: row.customerName || "Walk-in customer", status: row.saleStatus });
                          saleCancel.reset();
                          purchaseCancel.reset();
                        }}>Cancel</button>
                        : null}
                      {row.saleStatus === "CANCELLED" || row.saleStatus === "RETURNED" ? "—" : null}
                    </div></td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle title="Sales returns" subtitle={`${salesReturns.data?.length ?? 0} returns posted against finalized sales`} />
                <DataTable headers={["RETURN", "INVOICE", "CUSTOMER", "DATE", "AMOUNT", "REFUNDED", "CREDIT NOTE", "STATUS", "ACTIONS"]} empty="No sales returns recorded.">
                  {(salesReturns.data ?? []).map(row => <tr key={row.returnId}>
                    <td className="strong-cell">{row.returnNumber}</td>
                    <td>{row.invoiceNumber}</td>
                    <td>{row.customerName || "Walk-in customer"}</td>
                    <td>{dateText(row.returnDate)}</td>
                    <td>{money(row.refundAmount)}</td>
                    <td>{money(row.refundedAmount)}</td>
                    <td>{row.creditNoteNumber ? <span>{row.creditNoteNumber} <StatusBadge status={row.creditNoteStatus ?? "ISSUED"} /></span> : "—"}</td>
                    <td><StatusBadge status={row.returnStatus} /></td>
                    <td>{Number(row.availableRefund) > 0 && salesRefundOptions.data?.periods.length
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setRefundTarget({
                          type: "sale",
                          returnId: row.returnId,
                          returnNumber: row.returnNumber,
                          invoiceNumber: row.invoiceNumber,
                          contactName: row.customerName || "Walk-in customer",
                          availableRefund: row.availableRefund,
                        });
                        setRefundAmount(row.availableRefund);
                        setRefundDate(localDateInput());
                        setRefundAccountId(String(salesRefundOptions.data.accounts[0]?.accountId ?? ""));
                        setRefundMethodId(String(salesRefundOptions.data.methods[0]?.paymentMethodId ?? ""));
                        setRefundReference("");
                        saleRefundCreate.reset();
                        purchaseRefundCreate.reset();
                      }}>Refund</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle title="Customer credit notes" subtitle="Overpaid returns generate credit notes that can be refunded or applied to open invoices." />
                <DataTable headers={["CREDIT NOTE", "RETURN", "CUSTOMER", "DATE", "AMOUNT", "AVAILABLE", "STATUS", "ACTIONS"]} empty="No customer credit notes issued.">
                  {(salesCreditNotes.data ?? []).map(row => <tr key={row.creditNoteId}>
                    <td className="strong-cell">{row.creditNoteNumber}</td>
                    <td>{row.returnNumber || "—"}</td>
                    <td>{row.customerName}</td>
                    <td>{fiscalDateText(row.creditDate)}</td>
                    <td>{money(row.creditAmount)}</td>
                    <td>{money(row.availableAmount)}</td>
                    <td><StatusBadge status={row.status} /></td>
                    <td>{row.status === "ISSUED" && Number(row.availableAmount) > 0 && salesRefundOptions.data
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setNoteTarget({
                          type: "credit",
                          noteId: row.creditNoteId,
                          noteNumber: row.creditNoteNumber,
                          contactId: row.customerId,
                          contactName: row.customerName,
                          sourceDocumentId: row.sourceSaleId ?? null,
                          availableAmount: row.availableAmount,
                        });
                        setNoteTargetInvoiceId("");
                        creditNoteApply.reset();
                        debitNoteApply.reset();
                      }}>Apply to invoice</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
              </section>
                </>
              )}
            </>
          )}
          {signedIn && !anyLoading && !currentError && active === "purchases" && (
            <>
              <section className="panel module-panel">
                <PanelTitle title="Purchase invoices" subtitle="Drafts do not update stock or payables. Finalized invoices support cancellations, returns, refunds, and debit notes." />
                {purchasePaymentOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot make supplier payments.</p>}
                {purchasePaymentOptions.isError && purchasePaymentOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Payment options unavailable: {purchasePaymentOptions.error.message}</p>}
                {purchaseFinalizationOptions.isLoading && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Loading finalization options…</p>}
                {purchaseFinalizationOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view invoices but cannot finalize purchases.</p>}
                {purchaseFinalizationOptions.isError && purchaseFinalizationOptions.error?.data?.code !== "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-red-700" role="alert">Finalization options unavailable: {purchaseFinalizationOptions.error.message}</p>}
                {purchaseFinalizationOptions.data?.periods.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Open a fiscal year and accounting period before finalizing purchase invoices.</p>}
                <DataTable headers={["INVOICE", "SUPPLIER", "DATE", "TOTAL", "PAID", "DUE", "STATUS", "ACTIONS"]} empty="No purchase invoices found.">
                  {(purchasesPage.data?.items ?? []).map(row => <tr key={row.purchaseId}>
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
                      {row.purchaseStatus === "DRAFT" && purchaseCancelOptions.data
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setCancelDate(localDateInput());
                          setCancelReason("");
                          setCancellingDocument({ type: "purchase", id: row.purchaseId, invoiceNumber: row.invoiceNumber, contactName: row.supplierName, status: row.purchaseStatus });
                          saleCancel.reset();
                          purchaseCancel.reset();
                        }}>Cancel</button>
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
                      {row.purchaseStatus === "FINALIZED" && purchaseReturnOptions.data?.periods.length
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setReturnDate(localDateInput());
                          setReturnReason("");
                          setReturningDocument({ type: "purchase", id: row.purchaseId, invoiceNumber: row.invoiceNumber, contactName: row.supplierName });
                          saleReturnCreate.reset();
                          purchaseReturnCreate.reset();
                        }}>Return</button>
                        : null}
                      {row.purchaseStatus === "FINALIZED" && Number(row.paidAmount) === 0 && purchaseCancelOptions.data?.periods.length
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setCancelDate(localDateInput());
                          setCancelReason("");
                          setCancellingDocument({ type: "purchase", id: row.purchaseId, invoiceNumber: row.invoiceNumber, contactName: row.supplierName, status: row.purchaseStatus });
                          saleCancel.reset();
                          purchaseCancel.reset();
                        }}>Cancel</button>
                        : null}
                      {row.purchaseStatus === "CANCELLED" || row.purchaseStatus === "RETURNED" ? "—" : null}
                    </div></td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle title="Purchase returns" subtitle={`${purchaseReturns.data?.length ?? 0} returns posted against finalized purchases`} />
                <DataTable headers={["RETURN", "INVOICE", "SUPPLIER", "DATE", "AMOUNT", "REFUNDED", "DEBIT NOTE", "STATUS", "ACTIONS"]} empty="No purchase returns recorded.">
                  {(purchaseReturns.data ?? []).map(row => <tr key={row.purchaseReturnId}>
                    <td className="strong-cell">{row.returnNumber}</td>
                    <td>{row.invoiceNumber}</td>
                    <td>{row.supplierName}</td>
                    <td>{dateText(row.returnDate)}</td>
                    <td>{money(row.totalAmount)}</td>
                    <td>{money(row.refundedAmount)}</td>
                    <td>{row.debitNoteNumber ? <span>{row.debitNoteNumber} <StatusBadge status={row.debitNoteStatus ?? "ISSUED"} /></span> : "—"}</td>
                    <td><StatusBadge status={row.returnStatus} /></td>
                    <td>{Number(row.availableRefund) > 0 && purchaseRefundOptions.data?.periods.length
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setRefundTarget({
                          type: "purchase",
                          returnId: row.purchaseReturnId,
                          returnNumber: row.returnNumber,
                          invoiceNumber: row.invoiceNumber,
                          contactName: row.supplierName,
                          availableRefund: row.availableRefund,
                        });
                        setRefundAmount(row.availableRefund);
                        setRefundDate(localDateInput());
                        setRefundAccountId(String(purchaseRefundOptions.data.accounts[0]?.accountId ?? ""));
                        setRefundMethodId(String(purchaseRefundOptions.data.methods[0]?.paymentMethodId ?? ""));
                        setRefundReference("");
                        saleRefundCreate.reset();
                        purchaseRefundCreate.reset();
                      }}>Receive refund</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle title="Supplier debit notes" subtitle="Overpaid purchase returns generate debit notes that can be refunded or applied to open supplier invoices." />
                <DataTable headers={["DEBIT NOTE", "RETURN", "SUPPLIER", "DATE", "AMOUNT", "AVAILABLE", "STATUS", "ACTIONS"]} empty="No supplier debit notes issued.">
                  {(purchaseDebitNotes.data ?? []).map(row => <tr key={row.debitNoteId}>
                    <td className="strong-cell">{row.debitNoteNumber}</td>
                    <td>{row.returnNumber || "—"}</td>
                    <td>{row.supplierName}</td>
                    <td>{fiscalDateText(row.debitDate)}</td>
                    <td>{money(row.debitAmount)}</td>
                    <td>{money(row.availableAmount)}</td>
                    <td><StatusBadge status={row.status} /></td>
                    <td>{row.status === "ISSUED" && Number(row.availableAmount) > 0 && purchaseRefundOptions.data
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setNoteTarget({
                          type: "debit",
                          noteId: row.debitNoteId,
                          noteNumber: row.debitNoteNumber,
                          contactId: row.supplierId,
                          contactName: row.supplierName,
                          sourceDocumentId: row.sourcePurchaseId ?? null,
                          availableAmount: row.availableAmount,
                        });
                        setNoteTargetInvoiceId("");
                        creditNoteApply.reset();
                        debitNoteApply.reset();
                      }}>Apply to invoice</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
              </section>
            </>
          )}
          {signedIn && !anyLoading && !currentError && active === "expenses" && (
            <>
              <section className="panel module-panel">
                <PanelTitle title="Expenses" subtitle="Submit expenses for approval, post approved accruals to accounting, and record partial or full payments." />
                {expenseApprovalOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can submit expenses but cannot approve or cancel them.</p>}
                {expensePaymentOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role cannot record expense payments.</p>}
                {expenseApprovalOptions.data?.periods.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Open a fiscal year and accounting period before approving expenses.</p>}
                <DataTable headers={["REFERENCE", "DATE", "CATEGORY", "PAYEE / DESCRIPTION", "AMOUNT", "PAID", "DUE", "APPROVAL", "PAYMENT", "ACTIONS"]} empty="No expenses found.">
                  {(expensesPage.data?.items ?? []).map(row => <tr key={row.expenseId}>
                    <td className="strong-cell">{row.expenseNumber}{row.journalNumber && <small className="record-detail">{row.journalNumber}</small>}</td>
                    <td>{fiscalDateText(row.expenseDate)}</td>
                    <td>{row.categoryName}</td>
                    <td><b>{row.description}</b>{(row.payeeName || row.referenceNumber) && <small className="record-detail">{[row.payeeName, row.referenceNumber].filter(Boolean).join(" · ")}</small>}</td>
                    <td>{money(row.totalAmount)}</td>
                    <td>{money(row.paidAmount)}</td>
                    <td>{money(row.dueAmount)}</td>
                    <td><StatusBadge status={row.approvalStatus} /></td>
                    <td><StatusBadge status={row.expenseStatus} /></td>
                    <td><div className="flex flex-wrap gap-2">
                      {(row.approvalStatus === "PENDING" || row.approvalStatus === "DRAFT") && expenseApprovalOptions.data?.periods.length
                        ? <button type="button" className="button button-primary" onClick={() => {
                          setExpenseActionDate(localDateInput());
                          setExpenseActionReason("");
                          setExpenseActionTarget({ mode: "approve", expenseId: row.expenseId, expenseNumber: row.expenseNumber, description: row.description ?? "", totalAmount: row.totalAmount, approvalStatus: row.approvalStatus });
                          expenseApprove.reset(); expenseReject.reset(); expenseCancel.reset();
                        }}>Approve</button>
                        : null}
                      {(row.approvalStatus === "PENDING" || row.approvalStatus === "DRAFT") && expenseApprovalOptions.data
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setExpenseActionDate(localDateInput());
                          setExpenseActionReason("");
                          setExpenseActionTarget({ mode: "reject", expenseId: row.expenseId, expenseNumber: row.expenseNumber, description: row.description ?? "", totalAmount: row.totalAmount, approvalStatus: row.approvalStatus });
                          expenseApprove.reset(); expenseReject.reset(); expenseCancel.reset();
                        }}>Reject</button>
                        : null}
                      {row.approvalStatus === "APPROVED" && Number(row.dueAmount) > 0 && expensePaymentOptions.data?.periods.length
                        ? <button type="button" className="button button-primary" onClick={() => {
                          setExpensePayTarget({ expenseId: row.expenseId, expenseNumber: row.expenseNumber, description: row.description ?? "", dueAmount: row.dueAmount });
                          setExpensePayAmount(row.dueAmount);
                          setExpensePayDate(localDateInput());
                          setExpensePayAccountId(String(expensePaymentOptions.data.accounts[0]?.accountId ?? ""));
                          setExpensePayMethodId(String(expensePaymentOptions.data.methods[0]?.paymentMethodId ?? ""));
                          setExpensePayReference("");
                          expensePay.reset();
                        }}>Pay</button>
                        : null}
                      {((row.approvalStatus === "PENDING" || row.approvalStatus === "DRAFT") && expenseApprovalOptions.data)
                        || (row.approvalStatus === "APPROVED" && Number(row.paidAmount) === 0 && expenseApprovalOptions.data?.periods.length)
                        ? <button type="button" className="button button-secondary" onClick={() => {
                          setExpenseActionDate(localDateInput());
                          setExpenseActionReason("");
                          setExpenseActionTarget({ mode: "cancel", expenseId: row.expenseId, expenseNumber: row.expenseNumber, description: row.description ?? "", totalAmount: row.totalAmount, approvalStatus: row.approvalStatus });
                          expenseApprove.reset(); expenseReject.reset(); expenseCancel.reset();
                        }}>Cancel</button>
                        : null}
                      {row.approvalStatus === "REJECTED" || row.approvalStatus === "CANCELLED" ? "—" : null}
                    </div></td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle title="Expense payments" subtitle={`${expensePaymentsList.data?.length ?? 0} disbursements posted to cash/bank and accounts payable`} />
                <DataTable headers={["DATE", "EXPENSE", "CATEGORY", "ACCOUNT", "METHOD", "AMOUNT", "STATUS"]} empty="No expense payments recorded.">
                  {(expensePaymentsList.data ?? []).map(row => <tr key={row.expensePaymentId}>
                    <td>{dateText(row.paymentDate)}</td>
                    <td className="strong-cell">{row.expenseNumber}</td>
                    <td>{row.categoryName}</td>
                    <td>{row.accountName}</td>
                    <td>{row.paymentMethod || "—"}</td>
                    <td>{money(row.amount)}</td>
                    <td><StatusBadge status={row.status} /></td>
                  </tr>)}
                </DataTable>
              </section>
            </>
          )}
          {signedIn && !anyLoading && !currentError && active === "day-book" && (
            <>
              <section className="panel module-panel">
                <PanelTitle
                  title="Cash registers (open & close)"
                  subtitle="Track drawer opening counts, closing counts, and variance against recorded account balances."
                  action={registerOptions.data && registerOptions.data.accounts.some(account => !account.hasOpenSession)
                    ? <button type="button" className="button button-primary" onClick={() => {
                      const available = registerOptions.data.accounts.find(account => !account.hasOpenSession);
                      setRegisterAccountId(String(available?.accountId ?? ""));
                      setRegisterOpeningBalance(available?.currentBalance ?? "0.00");
                      registerOpenMutation.reset();
                      setOpenRegisterModal(true);
                    }}><Plus size={16} />Open register</button>
                    : undefined}
                />
                {registerOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view register history but cannot open or close cash registers.</p>}
                <DataTable headers={["ACCOUNT", "USER", "OPENED", "OPENING", "CLOSING", "CLOSED", "STATUS", "ACTIONS"]} empty="No cash register sessions recorded.">
                  {(registerSessionsPage.data?.items ?? []).map(row => <tr key={row.registerId}>
                    <td className="strong-cell">{row.accountName}<small className="record-detail">Book: {money(row.accountCurrentBalance)}</small></td>
                    <td>{row.userName || row.userEmail || `User #${row.userId}`}</td>
                    <td>{dateText(row.openedAt)}</td>
                    <td>{money(row.openingBalance)}</td>
                    <td>{row.closingBalance == null ? "—" : money(row.closingBalance)}</td>
                    <td>{dateText(row.closedAt)}</td>
                    <td><StatusBadge status={row.status} /></td>
                    <td>{row.status === "OPEN" && registerOptions.data
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        const mustForce = row.userId !== me.data?.id && me.data?.role !== "admin";
                        setCloseRegisterTarget({
                          registerId: row.registerId,
                          accountName: row.accountName,
                          openingBalance: row.openingBalance,
                          expectedBalance: row.accountCurrentBalance,
                          openedByUserId: row.userId,
                        });
                        setRegisterClosingBalance(row.accountCurrentBalance);
                        setRegisterForceClose(mustForce);
                        setRegisterCloseNotes("");
                        registerCloseMutation.reset();
                      }}>{row.userId !== me.data?.id && me.data?.role !== "admin" ? "Force close" : "Close"}</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle
                  title="Cash receipts & payments"
                  subtitle="Direct cash or bank receipts and payments posted to ledger accounts."
                  action={daybookEntryOptions.data && daybookEntryOptions.data.accounts.length > 0 && daybookEntryOptions.data.glAccounts.length > 1 && daybookEntryOptions.data.periods.length > 0
                    ? <div className="flex flex-wrap gap-2">
                      <button type="button" className="button button-primary" onClick={() => {
                        const acct = daybookEntryOptions.data.accounts[0];
                        const offset = daybookEntryOptions.data.glAccounts.find(gl => gl.accountId !== acct?.glAccountId);
                        setEntryAccountId(String(acct?.accountId ?? ""));
                        setEntryOffsetGlId(String(offset?.accountId ?? ""));
                        setEntryContactId("");
                        setEntryAmount("");
                        setEntryDate(localDateInput());
                        setEntryReference("");
                        setEntryDescription("");
                        daybookEntryPost.reset();
                        setEntryModalType("RECEIPT");
                      }}><Plus size={16} />Record receipt</button>
                      <button type="button" className="button button-secondary" onClick={() => {
                        const acct = daybookEntryOptions.data.accounts[0];
                        const offset = daybookEntryOptions.data.glAccounts.find(gl => gl.accountId !== acct?.glAccountId);
                        setEntryAccountId(String(acct?.accountId ?? ""));
                        setEntryOffsetGlId(String(offset?.accountId ?? ""));
                        setEntryContactId("");
                        setEntryAmount("");
                        setEntryDate(localDateInput());
                        setEntryReference("");
                        setEntryDescription("");
                        daybookEntryPost.reset();
                        setEntryModalType("PAYMENT");
                      }}>Record payment</button>
                    </div>
                    : undefined}
                />
                {daybookEntryOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view Day Book entries but cannot record cash receipts or payments.</p>}
                <DataTable headers={["DATE", "ENTRY", "TYPE", "ACCOUNT", "DESCRIPTION", "AMOUNT", "JOURNAL", "STATUS", "ACTIONS"]} empty="No direct cash receipts or payments recorded.">
                  {(daybookEntriesPage.data?.items ?? []).map(row => <tr key={row.entryId}>
                    <td>{dateText(row.entryDate)}</td>
                    <td className="strong-cell">{row.entryNumber}{row.referenceNumber && <small className="record-detail">{row.referenceNumber}</small>}</td>
                    <td><StatusBadge status={row.entryType} /></td>
                    <td>{row.accountName}</td>
                    <td><b>{row.description || "—"}</b>{row.contactName && <small className="record-detail">{row.contactName}</small>}</td>
                    <td>{money(row.amount)}</td>
                    <td>{row.journalNumber}</td>
                    <td><StatusBadge status={row.status} /></td>
                    <td>{row.status === "POSTED" && daybookEntryOptions.data?.periods.length
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setCancelEntryDate(localDateInput());
                        setCancelEntryReason("");
                        setCancelEntryTarget({
                          entryId: row.entryId,
                          entryNumber: row.entryNumber,
                          entryType: row.entryType,
                          accountName: row.accountName,
                          amount: row.amount,
                        });
                        daybookEntryCancel.reset();
                      }}>Cancel</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle
                  title="Cash & bank transfers"
                  subtitle={`Financial accounts: ${(accounts.data ?? []).map(account => `${account.name} (${money(account.balance)})`).join(" · ") || "none configured"}`}
                  action={accountTransferOptions.data && accountTransferOptions.data.accounts.length >= 2 && accountTransferOptions.data.periods.length > 0
                    ? <button type="button" className="button button-primary" onClick={() => {
                      const opts = accountTransferOptions.data.accounts;
                      setTransferFromId(String(opts[0]?.accountId ?? ""));
                      setTransferToId(String(opts[1]?.accountId ?? ""));
                      setTransferAmount("");
                      setTransferDate(localDateInput());
                      setTransferReference("");
                      setTransferDescription("");
                      accountTransferCreate.reset();
                      setTransferModalOpen(true);
                    }}><Plus size={16} />New transfer</button>
                    : undefined}
                />
                {accountTransferOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view Day Book entries but cannot transfer funds between accounts.</p>}
                {accountTransferOptions.data && accountTransferOptions.data.accounts.length < 2 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Configure at least two active cash or bank accounts to record transfers.</p>}
                {accountTransferOptions.data?.periods.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Open a fiscal year and accounting period before transferring funds between accounts.</p>}
                <DataTable headers={["DATE", "REFERENCE", "FROM", "TO", "DESCRIPTION", "AMOUNT", "JOURNAL", "STATUS", "ACTIONS"]} empty="No cash or bank account transfers recorded.">
                  {(accountTransfersPage.data?.items ?? []).map(row => <tr key={row.transferId}>
                    <td>{dateText(row.transferDate)}</td>
                    <td className="strong-cell">{row.referenceNumber || `TRF-${row.transferId}`}</td>
                    <td>{row.fromAccountName}</td>
                    <td>{row.toAccountName}</td>
                    <td>{row.description || "—"}</td>
                    <td>{money(row.amount)}</td>
                    <td>{row.journalNumber || "—"}</td>
                    <td><StatusBadge status={row.status} /></td>
                    <td>{row.status === "POSTED" && accountTransferOptions.data?.periods.length
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setCancelTransferDate(localDateInput());
                        setCancelTransferReason("");
                        setCancelTransferTarget({
                          transferId: row.transferId,
                          referenceNumber: row.referenceNumber || `TRF-${row.transferId}`,
                          fromAccountName: row.fromAccountName,
                          toAccountName: row.toAccountName,
                          amount: row.amount,
                        });
                        accountTransferCancel.reset();
                      }}>Cancel</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
              </section>
              <section className="panel module-panel">
                <PanelTitle
                  title="Capital & drawings"
                  subtitle="Owner capital investments and withdrawals posted to equity and cash/bank accounts."
                  action={capitalOptions.data && capitalOptions.data.accounts.length > 0 && capitalOptions.data.equityAccounts.length > 0 && capitalOptions.data.periods.length > 0
                    ? <div className="flex flex-wrap gap-2">
                      <button type="button" className="button button-primary" onClick={() => {
                        setCapitalAccountId(String(capitalOptions.data.accounts[0]?.accountId ?? ""));
                        setCapitalEquityId(String(capitalOptions.data.equityAccounts.find(a => a.accountCode === "3000")?.accountId ?? capitalOptions.data.equityAccounts[0]?.accountId ?? ""));
                        setCapitalAmount("");
                        setCapitalDate(localDateInput());
                        setCapitalReference("");
                        setCapitalDescription("");
                        capitalPost.reset();
                        setCapitalModalType("INVESTMENT");
                      }}><Plus size={16} />Record investment</button>
                      <button type="button" className="button button-secondary" onClick={() => {
                        setCapitalAccountId(String(capitalOptions.data.accounts[0]?.accountId ?? ""));
                        setCapitalEquityId(String(capitalOptions.data.equityAccounts.find(a => a.accountCode === "3000")?.accountId ?? capitalOptions.data.equityAccounts[0]?.accountId ?? ""));
                        setCapitalAmount("");
                        setCapitalDate(localDateInput());
                        setCapitalReference("");
                        setCapitalDescription("");
                        capitalPost.reset();
                        setCapitalModalType("DRAWING");
                      }}>Record withdrawal</button>
                    </div>
                    : undefined}
                />
                {capitalOptions.error?.data?.code === "FORBIDDEN" && <p className="px-4 pb-3 text-sm text-slate-600" role="status">Your role can view Day Book entries but cannot post capital investments or withdrawals.</p>}
                {capitalOptions.data && capitalOptions.data.equityAccounts.length === 0 && <p className="px-4 pb-3 text-sm text-amber-800" role="status">Configure an active Equity account (such as 3000 Owner Capital) before posting capital entries.</p>}
                <DataTable headers={["DATE", "ENTRY", "TYPE", "ACCOUNT", "DESCRIPTION", "AMOUNT", "JOURNAL", "STATUS", "ACTIONS"]} empty="No capital investments or withdrawals recorded.">
                  {(capitalEntriesPage.data?.items ?? []).map(row => <tr key={row.entryId}>
                    <td>{dateText(row.entryDate)}</td>
                    <td className="strong-cell">{row.entryNumber}{row.referenceNumber && <small className="record-detail">{row.referenceNumber}</small>}</td>
                    <td><StatusBadge status={row.entryType} /></td>
                    <td>{row.accountName}</td>
                    <td>{row.description || "—"}</td>
                    <td>{money(row.amount)}</td>
                    <td>{row.journalNumber}</td>
                    <td><StatusBadge status={row.status} /></td>
                    <td>{row.status === "POSTED" && capitalOptions.data?.periods.length
                      ? <button type="button" className="button button-secondary" onClick={() => {
                        setCancelCapitalDate(localDateInput());
                        setCancelCapitalReason("");
                        setCancelCapitalTarget({
                          entryId: row.entryId,
                          entryNumber: row.entryNumber,
                          entryType: row.entryType,
                          accountName: row.accountName,
                          amount: row.amount,
                        });
                        capitalCancel.reset();
                      }}>Cancel</button>
                      : "—"}</td>
                  </tr>)}
                </DataTable>
                {capitalEntriesPage.data && <PaginationControls page={capitalEntriesPage.data.page} pageSize={capitalEntriesPage.data.pageSize} total={capitalEntriesPage.data.total} totalPages={capitalEntriesPage.data.totalPages} onPageChange={setCapitalPageNum} isFetching={capitalEntriesPage.isFetching} />}
              </section>
              <section className="panel module-panel">
                <PanelTitle title="Posted financial activity" subtitle="All posted cash and bank journal movements in the active branch." />
                <DataTable headers={["DATE", "REFERENCE", "SOURCE", "ACCOUNT", "DEBIT", "CREDIT"]} empty="No posted day-book transactions found.">
                  {(dayBookPage.data?.items ?? []).map((row, index) => <tr key={`${row.journalId}-${row.financialAccountId}-${index}`}>
                    <td>{dateText(row.transactionDate)}</td><td className="strong-cell">{row.referenceNumber}</td><td>{row.sourceType || row.description || "Journal"}</td>
                    <td>{row.accountName}</td><td>{money(row.debit)}</td><td>{money(row.credit)}</td>
                  </tr>)}
                </DataTable>
                {dayBookPage.data && <PaginationControls page={dayBookPage.data.page} pageSize={dayBookPage.data.pageSize} total={dayBookPage.data.total} totalPages={dayBookPage.data.totalPages} onPageChange={setDayBookPageNum} onPageSizeChange={s => { setPageSize(s); setDayBookPageNum(1); }} isFetching={dayBookPage.isFetching} />}
              </section>
            </>
          )}
          {signedIn && !anyLoading && !currentError && active === "accounting" && (
            <>
              <div className="panel module-panel p-3">
                <div className="flex flex-wrap gap-2" role="tablist" aria-label="Accounting views">
                  {([
                    { id: "journals", label: "Journals & Trial Balance" },
                    { id: "account-ledger", label: "General Ledger" },
                    { id: "contact-ledger", label: "Contact Ledger" },
                    { id: "aging", label: "Aging Report" },
                    { id: "statements", label: "P&L & Balance Sheet" },
                    { id: "stock-valuation", label: "Stock Valuation" },
                  ] as const).map(tab => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={accountingTab === tab.id}
                      className={`button ${accountingTab === tab.id ? "button-primary" : "button-secondary"}`}
                      onClick={() => setAccountingTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
              {accountingTab === "journals" && (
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
                    <section className="panel module-panel"><PanelTitle title="Trial balance" subtitle="Net posted activity including reversals" />
                      <DataTable headers={["CODE", "ACCOUNT", "DEBIT", "CREDIT"]} empty="No chart of accounts found.">
                        {(trialBalancePage.data?.items ?? []).map(row => <tr key={row.accountId}><td className="strong-cell">{row.accountCode}</td><td>{row.accountName}</td><td>{money(row.debit)}</td><td>{money(row.credit)}</td></tr>)}
                      </DataTable>
                      {trialBalancePage.data && <PaginationControls page={trialBalancePage.data.page} pageSize={trialBalancePage.data.pageSize} total={trialBalancePage.data.total} totalPages={trialBalancePage.data.totalPages} onPageChange={setTrialBalancePageNum} isFetching={trialBalancePage.isFetching} />}
                    </section>
                    <section className="panel module-panel"><PanelTitle title="Journal entries" subtitle={`${journalsPage.data?.total ?? 0} entries`} />
                      <DataTable headers={["DATE", "JOURNAL", "SOURCE", "DESCRIPTION", "DEBIT", "CREDIT", "STATUS", "ACTION"]} empty="No journals found.">
                        {(journalsPage.data?.items ?? []).map(row => <tr key={row.journalId}>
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
                      {journalsPage.data && <PaginationControls page={journalsPage.data.page} pageSize={journalsPage.data.pageSize} total={journalsPage.data.total} totalPages={journalsPage.data.totalPages} onPageChange={setJournalsPageNum} onPageSizeChange={s => { setPageSize(s); setJournalsPageNum(1); }} isFetching={journalsPage.isFetching} />}
                    </section>
                  </div>
                </>
              )}
              {accountingTab === "account-ledger" && (
                <section className="panel module-panel">
                  <PanelTitle title="General ledger (account statement)" subtitle="Opening balance, chronological entries, and running balance per GL account." />
                  <div className="record-form p-4">
                    <div className="grid gap-3 md:grid-cols-3">
                      <label>GL Account<select value={ledgerAccountId} onChange={event => setLedgerAccountId(event.target.value)}>
                        <option value="">Select an account</option>
                        {(accountingReportOptions.data?.accounts ?? []).map(acc => <option value={acc.accountId} key={acc.accountId}>{acc.accountCode} · {acc.accountName} ({acc.accountType})</option>)}
                      </select></label>
                      <label>From date<input type="date" value={reportFromDate} onChange={event => setReportFromDate(event.target.value)} /></label>
                      <label>To date<input type="date" value={reportToDate} onChange={event => setReportToDate(event.target.value)} /></label>
                    </div>
                  </div>
                  {!ledgerAccountId
                    ? <div className="table-empty"><small>Select a GL account above to view its ledger.</small></div>
                    : accountLedgerQuery.isLoading
                      ? <div className="table-empty" role="status">Loading account ledger…</div>
                      : accountLedgerQuery.error
                        ? <div className="table-empty text-red-700" role="alert">{accountLedgerQuery.error.message}</div>
                        : accountLedgerQuery.data && (
                          <>
                            <div className="flex flex-wrap gap-6 px-4 pb-3 text-sm text-slate-700">
                              <span>Opening: <b>{money(accountLedgerQuery.data.openingBalance)}</b></span>
                              <span>Debits: <b>{money(accountLedgerQuery.data.totalDebit)}</b></span>
                              <span>Credits: <b>{money(accountLedgerQuery.data.totalCredit)}</b></span>
                              <span>Closing: <b>{money(accountLedgerQuery.data.closingBalance)}</b></span>
                            </div>
                            <DataTable headers={["DATE", "JOURNAL", "SOURCE", "CONTACT", "DESCRIPTION", "DEBIT", "CREDIT", "BALANCE"]} empty="No posted entries in this period.">
                              {accountLedgerQuery.data.entries.map(row => <tr key={row.journalLineId}>
                                <td>{fiscalDateText(row.journalDate)}</td>
                                <td className="strong-cell">{row.journalNumber}</td>
                                <td>{row.sourceType || "Manual"}</td>
                                <td>{row.contactName || "—"}</td>
                                <td>{row.description || "—"}</td>
                                <td>{money(row.debit)}</td>
                                <td>{money(row.credit)}</td>
                                <td className="strong-cell">{money(row.runningBalance)}</td>
                              </tr>)}
                            </DataTable>
                          </>
                        )}
                </section>
              )}
              {accountingTab === "contact-ledger" && (
                <section className="panel module-panel">
                  <PanelTitle title="Customer & supplier ledger" subtitle="Chronological receivables, payables, payments, returns, and adjustments for a contact." />
                  <div className="record-form p-4">
                    <div className="grid gap-3 md:grid-cols-3">
                      <label>Contact<select value={ledgerContactId} onChange={event => setLedgerContactId(event.target.value)}>
                        <option value="">Select a customer or supplier</option>
                        {(accountingReportOptions.data?.contacts ?? []).map(c => <option value={c.contactId} key={c.contactId}>{c.contactCode} · {c.contactName} ({c.contactType})</option>)}
                      </select></label>
                      <label>From date<input type="date" value={reportFromDate} onChange={event => setReportFromDate(event.target.value)} /></label>
                      <label>To date<input type="date" value={reportToDate} onChange={event => setReportToDate(event.target.value)} /></label>
                    </div>
                  </div>
                  {!ledgerContactId
                    ? <div className="table-empty"><small>Select a contact above to view their statement.</small></div>
                    : contactLedgerQuery.isLoading
                      ? <div className="table-empty" role="status">Loading contact ledger…</div>
                      : contactLedgerQuery.error
                        ? <div className="table-empty text-red-700" role="alert">{contactLedgerQuery.error.message}</div>
                        : contactLedgerQuery.data && (
                          <>
                            <div className="flex flex-wrap gap-6 px-4 pb-3 text-sm text-slate-700">
                              <span>Opening: <b>{money(contactLedgerQuery.data.openingBalance)}</b></span>
                              <span>Debits: <b>{money(contactLedgerQuery.data.totalDebit)}</b></span>
                              <span>Credits: <b>{money(contactLedgerQuery.data.totalCredit)}</b></span>
                              <span>Net closing (Dr − Cr): <b>{money(contactLedgerQuery.data.closingBalance)}</b></span>
                            </div>
                            <DataTable headers={["DATE", "JOURNAL", "ACCOUNT", "DESCRIPTION", "DEBIT", "CREDIT", "NET BALANCE"]} empty="No posted entries for this contact in this period.">
                              {contactLedgerQuery.data.entries.map(row => <tr key={row.journalLineId}>
                                <td>{fiscalDateText(row.journalDate)}</td>
                                <td className="strong-cell">{row.journalNumber}</td>
                                <td>{row.accountCode} · {row.accountName}</td>
                                <td>{row.description || "—"}</td>
                                <td>{money(row.debit)}</td>
                                <td>{money(row.credit)}</td>
                                <td className="strong-cell">{money(row.runningBalance)}</td>
                              </tr>)}
                            </DataTable>
                          </>
                        )}
                </section>
              )}
              {accountingTab === "aging" && (
                <section className="panel module-panel">
                  <PanelTitle title="Receivables & payables aging" subtitle="Unpaid finalized invoices grouped into 0–30, 31–60, 61–90, and >90 day buckets." />
                  <div className="record-form p-4">
                    <div className="form-two">
                      <label>Report type<select value={agingPartyType} onChange={event => setAgingPartyType(event.target.value as "CUSTOMER" | "SUPPLIER")}>
                        <option value="CUSTOMER">Customer Aging (Accounts Receivable)</option>
                        <option value="SUPPLIER">Supplier Aging (Accounts Payable)</option>
                      </select></label>
                      <label>As of date<input type="date" value={agingAsOfDate} onChange={event => setAgingAsOfDate(event.target.value)} /></label>
                    </div>
                  </div>
                  {agingQuery.isLoading
                    ? <div className="table-empty" role="status">Loading aging summary…</div>
                    : agingQuery.error
                      ? <div className="table-empty text-red-700" role="alert">{agingQuery.error.message}</div>
                      : agingQuery.data && (
                        <>
                          <div className="flex flex-wrap gap-6 px-4 pb-3 text-sm text-slate-700">
                            <span>0–30d: <b>{money(agingQuery.data.totals.current)}</b></span>
                            <span>31–60d: <b>{money(agingQuery.data.totals.days31to60)}</b></span>
                            <span>61–90d: <b>{money(agingQuery.data.totals.days61to90)}</b></span>
                            <span>&gt;90d: <b>{money(agingQuery.data.totals.over90)}</b></span>
                            <span>Total due: <b>{money(agingQuery.data.totals.totalDue)}</b></span>
                          </div>
                          <DataTable headers={["CODE", "PARTY", "INVOICES", "0–30 DAYS", "31–60 DAYS", "61–90 DAYS", ">90 DAYS", "TOTAL DUE"]} empty="No open balances found.">
                            {agingQuery.data.rows.map(row => <tr key={row.partyId}>
                              <td className="strong-cell">{row.contactCode}</td>
                              <td>{row.partyName}</td>
                              <td>{row.invoiceCount}</td>
                              <td>{money(row.current)}</td>
                              <td>{money(row.days31to60)}</td>
                              <td>{money(row.days61to90)}</td>
                              <td>{money(row.over90)}</td>
                              <td className="strong-cell">{money(row.totalDue)}</td>
                            </tr>)}
                          </DataTable>
                        </>
                      )}
                </section>
              )}
              {accountingTab === "statements" && (
                <section className="panel module-panel">
                  <PanelTitle title="Profit & Loss and Balance Sheet" subtitle="Derived directly from posted ledger activity." />
                  <div className="record-form p-4">
                    <div className="form-two">
                      <label>P&amp;L From date (optional)<input type="date" value={reportFromDate} onChange={event => setReportFromDate(event.target.value)} /></label>
                      <label>As of / To date<input type="date" value={reportToDate} onChange={event => setReportToDate(event.target.value)} /></label>
                    </div>
                  </div>
                  {statementsQuery.isLoading
                    ? <div className="table-empty" role="status">Loading financial statements…</div>
                    : statementsQuery.error
                      ? <div className="table-empty text-red-700" role="alert">{statementsQuery.error.message}</div>
                      : statementsQuery.data && (
                        <div className="accounting-workspace">
                          <section className="panel module-panel">
                            <PanelTitle title="Income statement (P&L)" subtitle={`Net profit: ${money(statementsQuery.data.profitAndLoss.netProfit)}`} />
                            <DataTable headers={["SECTION", "CODE", "ACCOUNT", "AMOUNT"]} empty="No revenue or expense activity in this period.">
                              {[
                                ...statementsQuery.data.profitAndLoss.revenue.map(item => ({ ...item, section: "Revenue" })),
                                ...statementsQuery.data.profitAndLoss.expenses.map(item => ({ ...item, section: "Expense" })),
                              ].map(row => <tr key={row.accountId}>
                                <td><StatusBadge status={row.section} /></td>
                                <td className="strong-cell">{row.accountCode}</td>
                                <td>{row.accountName}</td>
                                <td>{money(row.amount)}</td>
                              </tr>)}
                            </DataTable>
                            <div className="flex flex-wrap gap-6 p-4 text-sm text-slate-700">
                              <span>Total revenue: <b>{money(statementsQuery.data.profitAndLoss.totalRevenue)}</b></span>
                              <span>Total expenses: <b>{money(statementsQuery.data.profitAndLoss.totalExpenses)}</b></span>
                              <span>Net profit: <b>{money(statementsQuery.data.profitAndLoss.netProfit)}</b></span>
                            </div>
                          </section>
                          <section className="panel module-panel">
                            <PanelTitle title={`Balance sheet (as of ${fiscalDateText(statementsQuery.data.toDate)})`} subtitle={`Assets: ${money(statementsQuery.data.balanceSheet.totalAssets)} · L+E: ${money(statementsQuery.data.balanceSheet.totalLiabilitiesAndEquity)}`} />
                            <DataTable headers={["SECTION", "CODE", "ACCOUNT", "BALANCE"]} empty="No balance sheet activity as of this date.">
                              {[
                                ...statementsQuery.data.balanceSheet.assets.map(item => ({ ...item, section: "Asset" })),
                                ...statementsQuery.data.balanceSheet.liabilities.map(item => ({ ...item, section: "Liability" })),
                                ...statementsQuery.data.balanceSheet.equity.map(item => ({ ...item, section: "Equity" })),
                              ].map(row => <tr key={row.accountId}>
                                <td><StatusBadge status={row.section} /></td>
                                <td className="strong-cell">{row.accountCode}</td>
                                <td>{row.accountName}</td>
                                <td>{money(row.amount)}</td>
                              </tr>)}
                            </DataTable>
                            <div className="flex flex-wrap gap-6 p-4 text-sm text-slate-700">
                              <span>Total assets: <b>{money(statementsQuery.data.balanceSheet.totalAssets)}</b></span>
                              <span>Total liabilities: <b>{money(statementsQuery.data.balanceSheet.totalLiabilities)}</b></span>
                              <span>Current / retained earnings: <b>{money(statementsQuery.data.balanceSheet.currentEarnings)}</b></span>
                              <span>Total L + E: <b>{money(statementsQuery.data.balanceSheet.totalLiabilitiesAndEquity)}</b></span>
                            </div>
                          </section>
                        </div>
                      )}
                </section>
              )}
              {accountingTab === "stock-valuation" && (
                <section className="panel module-panel">
                  <PanelTitle
                    title="Inventory stock valuation"
                    subtitle={stockValuationQuery.data
                      ? `${stockValuationQuery.data.items.length} stock rows · Total qty: ${stockValuationQuery.data.totalQuantity} · Total value: ${money(stockValuationQuery.data.totalValue)}`
                      : "On-hand stock valued at product/variant purchase cost"}
                  />
                  {stockValuationQuery.isLoading
                    ? <div className="table-empty" role="status">Loading stock valuation…</div>
                    : stockValuationQuery.error
                      ? <div className="table-empty text-red-700" role="alert">{stockValuationQuery.error.message}</div>
                      : (
                        <DataTable headers={["WAREHOUSE", "SKU", "PRODUCT", "VARIANT", "ON HAND", "UNIT COST", "VALUE"]} empty="No stock records found.">
                          {(stockValuationQuery.data?.items ?? []).map(row => <tr key={row.stockId}>
                            <td>{row.warehouseName}</td>
                            <td className="strong-cell">{row.sku}</td>
                            <td>{row.productName}</td>
                            <td>{row.variantName || "Base"}</td>
                            <td>{row.quantityOnHand} {row.unitSymbol}</td>
                            <td>{money(row.unitCost)}</td>
                            <td className="strong-cell">{money(row.stockValue)}</td>
                          </tr>)}
                        </DataTable>
                      )}
                </section>
              )}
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
                  <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
                    {([
                      ["users", "Users & Access"],
                      ["roles", "Roles & Permissions"],
                      ["branches", "Branches"],
                      ["settings", "Settings & Tax Rates"],
                      ["fiscal", "Fiscal Years & Periods"],
                      ["audit", "Audit Log"],
                    ] as const).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`button ${adminTab === key ? "button-primary" : "button-secondary"}`}
                        onClick={() => setAdminTab(key)}
                      >{label}</button>
                    ))}
                  </div>

                  {adminTab === "users" && <>
                    <PanelTitle title="Users and access" subtitle="Create user accounts, manage profiles, assign branch roles, override permissions, or reset passwords." />
                    <form className="record-form p-5" onSubmit={submitManagedUser}>
                      <p className="text-sm text-slate-600">New accounts must verify their email before signing in. Passwords and verification links are never written to audit logs.</p>
                      <div className="form-two">
                        <label>Full name<input value={managedUserName} onChange={event => setManagedUserName(event.target.value)} maxLength={200} required /></label>
                        <label>Email address<input type="email" autoComplete="off" value={managedUserEmail} onChange={event => setManagedUserEmail(event.target.value)} maxLength={320} required /></label>
                      </div>
                      <div className="form-two">
                        <label>Initial password<input type="password" autoComplete="new-password" value={managedUserPassword} onChange={event => setManagedUserPassword(event.target.value)} minLength={12} maxLength={256} required /></label>
                        <label>SIMS role<select value={managedUserRoleId} onChange={event => setManagedUserRoleId(event.target.value)} required>
                          <option value="" disabled>Choose a role</option>
                          {(administration.data?.roles ?? []).filter(role => role.status && !role.deletedAt).map(role => <option value={role.roleId} key={role.roleId}>{role.roleName}</option>)}
                        </select></label>
                      </div>
                      <label>Branch<select value={managedUserBranchId} onChange={event => setManagedUserBranchId(event.target.value)} required>
                        <option value="" disabled>Choose a branch</option>
                        {(administration.data?.branches ?? []).filter(branch => branch.status).map(branch => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
                      </select></label>
                      <button type="submit" className="button button-primary w-full sm:w-auto" disabled={managedUserCreate.isPending || !managedUserRoleId || !managedUserBranchId}>
                        {managedUserCreate.isPending ? "Creating account…" : "Create user account"}<ArrowRight size={15} />
                      </button>
                    </form>
                    <DataTable headers={["USER", "EMAIL", "SIGN-IN", "ROLES & OVERRIDES", "STATUS", "LAST SIGN-IN", "ACTIONS"]} empty="No user accounts found.">
                      {(administrationUsers.data?.items ?? []).map(user => <tr key={user.id}>
                        <td className="strong-cell">{user.name || "Unnamed user"}</td>
                        <td>{user.email || "—"}{user.email && <small className="record-detail">{user.emailVerifiedAt ? "Email verified" : "Email not verified"}</small>}</td>
                        <td>{user.loginMethod || "—"}</td>
                        <td>{user.role === "admin"
                          ? "Full application administrator"
                          : <>
                            <span>{user.assignments.length
                              ? user.assignments.map(assignment => `${assignment.roleName} · ${assignment.branchName || "All branches"}`).join(", ")
                              : "No role assigned"}</span>
                            {user.permissionOverrides.length > 0 && <small className="record-detail">{user.permissionOverrides.length} permission override(s)</small>}
                          </>}</td>
                        <td><StatusBadge status={user.isActive ? "Active" : "Inactive"} /></td>
                        <td>{dateText(user.lastSignedIn)}</td>
                        <td><div className="flex flex-wrap gap-2">
                          {user.role === "admin"
                            ? <span className="text-xs text-slate-500">Managed outside this screen</span>
                            : <>
                              <button type="button" className="button button-secondary" onClick={() => setEditingUserProfile({
                                userId: user.id,
                                name: user.name || "",
                                email: user.email || "",
                              })}>Edit profile</button>
                              <button type="button" className="button button-secondary" onClick={() => setEditingUserAccess({
                                userId: user.id,
                                email: user.email || "",
                                roleId: String(user.assignments[0]?.roleId ?? managedUserRoleId),
                                branchId: String(user.assignments[0]?.branchId ?? managedUserBranchId),
                                addRoleId: String(administration.data?.roles.find(r => r.status)?.roleId ?? ""),
                                addBranchId: String(administration.data?.branches.find(b => b.status)?.id ?? ""),
                                overridePermissionId: String(administration.data?.permissions[0]?.permissionId ?? ""),
                                overrideBranchId: "",
                                overrideMode: "ALLOW",
                              })}>Access &amp; permissions</button>
                              {user.loginMethod === "local" && <button type="button" className="button button-secondary" onClick={() => setResettingUserPassword({
                                userId: user.id,
                                email: user.email || "",
                                newPassword: "",
                              })}>Reset password</button>}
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
                  </>}

                  {adminTab === "roles" && <>
                    <PanelTitle title="Roles & permission matrix" subtitle="Create custom roles, update role status, and assign granular module permissions." />
                    <form className="record-form p-5" onSubmit={submitRoleCreate}>
                      <div className="form-two">
                        <label>New role name<input value={newRoleName} onChange={event => setNewRoleName(event.target.value)} maxLength={100} placeholder="e.g. Store Supervisor" required /></label>
                        <label>Description<input value={newRoleDescription} onChange={event => setNewRoleDescription(event.target.value)} maxLength={255} placeholder="Optional summary of responsibilities" /></label>
                      </div>
                      <button type="submit" className="button button-primary w-full sm:w-auto" disabled={roleCreateMutation.isPending}>
                        {roleCreateMutation.isPending ? "Creating role…" : "Create role"}<Plus size={15} />
                      </button>
                    </form>
                    <div className="flex flex-wrap gap-2 px-1">
                      {(administration.data?.roles ?? []).map(role => (
                        <button
                          key={role.roleId}
                          type="button"
                          className={`button ${String(role.roleId) === selectedRoleId ? "button-primary" : "button-secondary"}`}
                          onClick={() => setSelectedRoleId(String(role.roleId))}
                        >{role.roleName} {!role.status ? "(Inactive)" : ""}</button>
                      ))}
                    </div>
                    {selectedRoleId && <>
                      <form className="record-form p-5" onSubmit={submitRoleUpdate}>
                        <div className="form-two">
                          <label>Role name<input value={editRoleName} onChange={event => setEditRoleName(event.target.value)} maxLength={100} required /></label>
                          <label>Description<input value={editRoleDescription} onChange={event => setEditRoleDescription(event.target.value)} maxLength={255} /></label>
                        </div>
                        <label className="flex flex-row items-center gap-2 text-sm font-medium text-slate-700">
                          <input type="checkbox" checked={editRoleStatus} onChange={event => setEditRoleStatus(event.target.checked)} />
                          <span>Role is active</span>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button type="submit" className="button button-secondary" disabled={roleUpdateMutation.isPending}>
                            {roleUpdateMutation.isPending ? "Updating role…" : "Save role details"}
                          </button>
                          <button type="button" className="button button-secondary" onClick={() => setRolePermIds((administration.data?.permissions ?? []).map(p => p.permissionId))}>Select all</button>
                          <button type="button" className="button button-secondary" onClick={() => setRolePermIds([])}>Clear all</button>
                          <button
                            type="button"
                            className="button button-primary"
                            disabled={rolePermissionsMutation.isPending}
                            onClick={() => rolePermissionsMutation.mutate({ roleId: Number(selectedRoleId), permissionIds: rolePermIds })}
                          >{rolePermissionsMutation.isPending ? "Saving permissions…" : `Save permissions (${rolePermIds.length})`}</button>
                        </div>
                      </form>
                      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {permissionsByModule.map(([moduleName, perms]) => (
                          <div key={moduleName} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">{moduleName}</div>
                            {perms.map(perm => {
                              const checked = rolePermIds.includes(perm.permissionId);
                              return (
                                <label key={perm.permissionId} className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={event => setRolePermIds(prev => event.target.checked
                                      ? [...prev, perm.permissionId]
                                      : prev.filter(id => id !== perm.permissionId))}
                                  />
                                  <span><b>{perm.permissionName}</b> <small className="text-slate-500">({moduleName}.{perm.actionName})</small></span>
                                </label>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </>}
                  </>}

                  {adminTab === "branches" && <>
                    <PanelTitle title="Branches" subtitle={`Signed in as ${administration.data?.user.name || administration.data?.user.email || "administrator"}`} />
                    <form className="record-form p-5" onSubmit={submitBranchCreate}>
                      <div className="form-two">
                        <label>Branch code<input value={newBranchCode} onChange={event => setNewBranchCode(event.target.value)} maxLength={50} placeholder="e.g. LHR" required /></label>
                        <label>Branch name<input value={newBranchName} onChange={event => setNewBranchName(event.target.value)} maxLength={200} placeholder="e.g. Lahore Regional Office" required /></label>
                      </div>
                      <div className="form-two">
                        <label>Phone<input value={newBranchPhone} onChange={event => setNewBranchPhone(event.target.value)} maxLength={30} /></label>
                        <label>Address<input value={newBranchAddress} onChange={event => setNewBranchAddress(event.target.value)} maxLength={500} /></label>
                      </div>
                      <div className="flex flex-wrap gap-6 text-sm text-slate-700">
                        <label className="flex flex-row items-center gap-2"><input type="checkbox" checked={newBranchDefault} onChange={event => setNewBranchDefault(event.target.checked)} /><span>Set as active default branch</span></label>
                        <label className="flex flex-row items-center gap-2"><input type="checkbox" checked={newBranchInitDefaults} onChange={event => setNewBranchInitDefaults(event.target.checked)} /><span>Provision Main Warehouse, system COA, and Cash Register</span></label>
                      </div>
                      <button type="submit" className="button button-primary w-full sm:w-auto" disabled={branchCreateMutation.isPending}>
                        {branchCreateMutation.isPending ? "Creating branch…" : "Create branch"}<Plus size={15} />
                      </button>
                    </form>
                    <DataTable headers={["CODE", "BRANCH", "PHONE / ADDRESS", "STATUS", "DEFAULT", "ACTIONS"]} empty="No branches configured.">
                      {(administration.data?.branches ?? []).map(row => <tr key={row.id}>
                        <td className="strong-cell">{row.code}</td>
                        <td>{row.name}</td>
                        <td>{row.phone || "—"}{row.address && <small className="record-detail">{row.address}</small>}</td>
                        <td><StatusBadge status={row.status ? "Active" : "Inactive"} /></td>
                        <td>{row.isDefault ? "Yes" : "No"}</td>
                        <td><button type="button" className="button button-secondary" onClick={() => setEditingBranch({
                          branchId: row.id,
                          branchCode: row.code,
                          branchName: row.name,
                          address: row.address ?? "",
                          phone: row.phone ?? "",
                          status: Boolean(row.status),
                          isDefault: Boolean(row.isDefault),
                        })}>Edit branch</button></td>
                      </tr>)}
                    </DataTable>
                  </>}

                  {adminTab === "settings" && <>
                    <PanelTitle title="Company & operational settings" subtitle="Configure global business details or branch-level overrides." />
                    <form className="record-form p-5" onSubmit={submitSettingsBatch}>
                      <label>Setting scope
                        <select value={settingsBranchScope} onChange={event => setSettingsBranchScope(event.target.value)}>
                          <option value="">Global (All branches default)</option>
                          {(administration.data?.branches ?? []).map(b => <option key={b.id} value={b.id}>Branch override · {b.code} ({b.name})</option>)}
                        </select>
                      </label>
                      <div className="form-two">
                        <label>Company / business name<input value={settingValuesDraft["company.name"] ?? ""} onChange={event => setSettingValuesDraft(s => ({ ...s, "company.name": event.target.value }))} maxLength={200} /></label>
                        <label>Tax registration / NTN<input value={settingValuesDraft["company.tax_number"] ?? ""} onChange={event => setSettingValuesDraft(s => ({ ...s, "company.tax_number": event.target.value }))} maxLength={150} /></label>
                      </div>
                      <div className="form-two">
                        <label>Currency code<input value={settingValuesDraft["company.currency"] ?? ""} onChange={event => setSettingValuesDraft(s => ({ ...s, "company.currency": event.target.value }))} maxLength={12} placeholder="USD / PKR" /></label>
                        <label>Phone<input value={settingValuesDraft["company.phone"] ?? ""} onChange={event => setSettingValuesDraft(s => ({ ...s, "company.phone": event.target.value }))} maxLength={50} /></label>
                      </div>
                      <label>Company address<input value={settingValuesDraft["company.address"] ?? ""} onChange={event => setSettingValuesDraft(s => ({ ...s, "company.address": event.target.value }))} maxLength={500} /></label>
                      <div className="form-two">
                        <label>Default minimum stock<input type="number" step="0.001" min="0" value={settingValuesDraft["inventory.default_min_stock"] ?? "0"} onChange={event => setSettingValuesDraft(s => ({ ...s, "inventory.default_min_stock": event.target.value }))} /></label>
                        <label>Require approval before paying expenses
                          <select value={settingValuesDraft["expenses.require_approval"] ?? "true"} onChange={event => setSettingValuesDraft(s => ({ ...s, "expenses.require_approval": event.target.value }))}>
                            <option value="true">Required (recommended)</option>
                            <option value="false">Optional</option>
                          </select>
                        </label>
                      </div>
                      <label>POS receipt footer<input value={settingValuesDraft["pos.receipt_footer"] ?? ""} onChange={event => setSettingValuesDraft(s => ({ ...s, "pos.receipt_footer": event.target.value }))} maxLength={500} /></label>
                      <button type="submit" className="button button-primary w-full sm:w-auto" disabled={settingsSaveMutation.isPending}>
                        {settingsSaveMutation.isPending ? "Saving settings…" : "Save settings"}<ArrowRight size={15} />
                      </button>
                    </form>
                    <form className="record-form p-5" onSubmit={submitCustomSetting}>
                      <p className="text-sm font-medium text-slate-700">Add or update a custom configuration key</p>
                      <div className="form-two">
                        <label>Setting key<input value={customSettingKey} onChange={event => setCustomSettingKey(event.target.value)} maxLength={150} placeholder="e.g. invoices.terms" required /></label>
                        <label>Group<input value={customSettingGroup} onChange={event => setCustomSettingGroup(event.target.value)} maxLength={100} required /></label>
                      </div>
                      <label>Setting value<input value={customSettingValue} onChange={event => setCustomSettingValue(event.target.value)} maxLength={2000} /></label>
                      <button type="submit" className="button button-secondary w-full sm:w-auto" disabled={settingsSaveMutation.isPending}>Save custom setting</button>
                    </form>
                    <DataTable headers={["GROUP", "KEY", "SCOPE", "VALUE", "UPDATED"]} empty="No settings stored yet.">
                      {(administration.data?.settings ?? []).map(s => {
                        const branchName = s.branchId === null ? "Global" : (administration.data?.branches.find(b => b.id === s.branchId)?.code ?? `Branch #${s.branchId}`);
                        return <tr key={s.settingId}>
                          <td>{s.settingGroup}</td>
                          <td className="strong-cell">{s.settingKey}</td>
                          <td>{branchName}</td>
                          <td>{s.settingValue || "—"}</td>
                          <td>{dateText(s.updatedAt)}</td>
                        </tr>;
                      })}
                    </DataTable>

                    <PanelTitle title="Tax rates" subtitle="Configure tax rules applied across sales and purchases." />
                    <form className="record-form p-5" onSubmit={submitTaxRateCreate}>
                      <div className="form-two">
                        <label>Tax name<input value={newTaxName} onChange={event => setNewTaxName(event.target.value)} maxLength={100} placeholder="e.g. Standard GST 18%" required /></label>
                        <label>Percentage (%)<input type="number" step="0.001" min="0" max="100" value={newTaxPercentage} onChange={event => setNewTaxPercentage(event.target.value)} required /></label>
                      </div>
                      <label>Applies to
                        <select value={newTaxType} onChange={event => setNewTaxType(event.target.value as "SALES" | "PURCHASE" | "BOTH")}>
                          <option value="BOTH">Sales &amp; Purchases</option>
                          <option value="SALES">Sales only</option>
                          <option value="PURCHASE">Purchases only</option>
                        </select>
                      </label>
                      <button type="submit" className="button button-primary w-full sm:w-auto" disabled={taxRateCreateMutation.isPending}>
                        {taxRateCreateMutation.isPending ? "Creating tax rate…" : "Add tax rate"}<Plus size={15} />
                      </button>
                    </form>
                    <DataTable headers={["TAX NAME", "PERCENTAGE", "TYPE", "STATUS", "ACTIONS"]} empty="No tax rates configured.">
                      {(administration.data?.taxRates ?? []).map(tax => <tr key={tax.taxId}>
                        <td className="strong-cell">{tax.taxName}</td>
                        <td>{Number(tax.taxPercentage).toFixed(2)}%</td>
                        <td>{tax.taxType}</td>
                        <td><StatusBadge status={tax.status ? "Active" : "Inactive"} /></td>
                        <td><button type="button" className="button button-secondary" onClick={() => setEditingTaxRate({
                          taxId: tax.taxId,
                          taxName: tax.taxName,
                          taxPercentage: String(tax.taxPercentage),
                          taxType: tax.taxType,
                          status: Boolean(tax.status),
                        })}>Edit tax</button></td>
                      </tr>)}
                    </DataTable>
                  </>}

                  {adminTab === "fiscal" && <>
                    <PanelTitle title="Fiscal years" subtitle="Open monthly accounting periods for posting financial transactions." />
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
                    <DataTable headers={["FISCAL YEAR", "START DATE", "END DATE", "STATUS"]} empty="No fiscal years configured.">
                      {(administration.data?.fiscalYears ?? []).map(year => <tr key={year.fiscalYearId}>
                        <td className="strong-cell">{year.yearName}</td>
                        <td>{fiscalDateText(year.startDate)}</td>
                        <td>{fiscalDateText(year.endDate)}</td>
                        <td><StatusBadge status={year.status} /></td>
                      </tr>)}
                    </DataTable>
                    <PanelTitle title="Accounting periods" subtitle="Close, reopen, or permanently lock monthly posting periods." />
                    <div className="px-1">
                      <label className="text-sm font-medium text-slate-700">Filter by fiscal year{" "}
                        <select className="ml-2 rounded border border-slate-300 px-2 py-1" value={periodFiscalYearFilter} onChange={event => setPeriodFiscalYearFilter(event.target.value)}>
                          <option value="">All fiscal years</option>
                          {(administration.data?.fiscalYears ?? []).map(y => <option key={y.fiscalYearId} value={y.fiscalYearId}>{y.yearName}</option>)}
                        </select>
                      </label>
                    </div>
                    <DataTable headers={["FISCAL YEAR", "PERIOD", "START", "END", "STATUS", "ACTIONS"]} empty="No accounting periods configured.">
                      {(administration.data?.periods ?? [])
                        .filter(p => !periodFiscalYearFilter || String(p.fiscalYearId) === periodFiscalYearFilter)
                        .map(p => <tr key={p.periodId}>
                          <td>{p.fiscalYearName}</td>
                          <td className="strong-cell">{p.periodName}</td>
                          <td>{fiscalDateText(p.startDate)}</td>
                          <td>{fiscalDateText(p.endDate)}</td>
                          <td><StatusBadge status={p.periodStatus} /></td>
                          <td><div className="flex flex-wrap gap-2">
                            {p.periodStatus === "OPEN" && <button type="button" className="button button-secondary" disabled={periodStatusMutation.isPending} onClick={() => periodStatusMutation.mutate({ periodId: p.periodId, periodStatus: "CLOSED" })}>Close</button>}
                            {p.periodStatus === "CLOSED" && <>
                              <button type="button" className="button button-secondary" disabled={periodStatusMutation.isPending} onClick={() => periodStatusMutation.mutate({ periodId: p.periodId, periodStatus: "OPEN" })}>Reopen</button>
                              <button type="button" className="button button-secondary" disabled={periodStatusMutation.isPending} onClick={() => periodStatusMutation.mutate({ periodId: p.periodId, periodStatus: "LOCKED" })}>Lock permanently</button>
                            </>}
                            {p.periodStatus === "LOCKED" && <span className="text-xs text-slate-500">Locked permanently</span>}
                          </div></td>
                        </tr>)}
                    </DataTable>
                  </>}

                  {adminTab === "audit" && <>
                    <PanelTitle title="System audit trail" subtitle="Immutable history of authentication, inventory, sales, purchases, expenses, accounting, POS, and admin actions." />
                    <div className="record-form p-5 space-y-3">
                      <div className="form-two">
                        <label>Search (user, action, record ID, payload)
                          <input value={auditSearch} onChange={event => { setAuditSearch(event.target.value); setAuditOffset(0); }} placeholder="Filter by keyword or ID..." maxLength={120} />
                        </label>
                        <label>Module
                          <select value={auditModuleFilter} onChange={event => { setAuditModuleFilter(event.target.value); setAuditOffset(0); }}>
                            <option value="">All modules</option>
                            {(auditLogOptions.data?.modules ?? []).map(m => <option key={m} value={m}>{m}</option>)}
                          </select>
                        </label>
                      </div>
                      <div className="form-two">
                        <label>Action
                          <select value={auditActionFilter} onChange={event => { setAuditActionFilter(event.target.value); setAuditOffset(0); }}>
                            <option value="">All actions</option>
                            {(auditLogOptions.data?.actions ?? []).map(a => <option key={a} value={a}>{a}</option>)}
                          </select>
                        </label>
                        <label>Record type
                          <select value={auditRecordTypeFilter} onChange={event => { setAuditRecordTypeFilter(event.target.value); setAuditOffset(0); }}>
                            <option value="">All record types</option>
                            {(auditLogOptions.data?.recordTypes ?? []).map(rt => <option key={rt} value={rt}>{rt}</option>)}
                          </select>
                        </label>
                      </div>
                      <div className="form-two">
                        <label>Actor
                          <select value={auditUserFilter} onChange={event => { setAuditUserFilter(event.target.value); setAuditOffset(0); }}>
                            <option value="">All users</option>
                            {(auditLogOptions.data?.users ?? []).map(u => <option key={u.id} value={u.id}>{u.name || u.email || `User #${u.id}`}</option>)}
                          </select>
                        </label>
                        <label>Branch
                          <select value={auditBranchFilter} onChange={event => { setAuditBranchFilter(event.target.value); setAuditOffset(0); }}>
                            <option value="">All branches</option>
                            {(auditLogOptions.data?.branches ?? []).map(b => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
                          </select>
                        </label>
                      </div>
                      <div className="form-two">
                        <label>From date<input type="date" value={auditFromDate} onChange={event => { setAuditFromDate(event.target.value); setAuditOffset(0); }} /></label>
                        <label>To date<input type="date" value={auditToDate} onChange={event => { setAuditToDate(event.target.value); setAuditOffset(0); }} /></label>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className="button button-secondary" onClick={() => {
                            setAuditModuleFilter(""); setAuditActionFilter(""); setAuditRecordTypeFilter("");
                            setAuditUserFilter(""); setAuditBranchFilter(""); setAuditFromDate("");
                            setAuditToDate(""); setAuditSearch(""); setAuditOffset(0);
                          }}>Reset filters</button>
                          <button type="button" className="button button-secondary" onClick={() => void auditLogsQuery.refetch()} disabled={auditLogsQuery.isFetching}>
                            {auditLogsQuery.isFetching ? "Refreshing…" : "Refresh"}
                          </button>
                          <button type="button" className="button button-secondary" disabled={!auditLogsQuery.data?.items.length} onClick={() => {
                            const items = auditLogsQuery.data?.items ?? [];
                            const escapeCsv = (val: unknown) => `"${String(val ?? "").replaceAll('"', '""')}"`;
                            const header = ["audit_id", "timestamp", "user", "branch", "module", "action", "record_type", "record_id", "ip_address", "old_values", "new_values"].join(",");
                            const rows = items.map(r => [
                              r.auditId,
                              new Date(r.createdAt).toISOString(),
                              r.userEmail || r.userName || r.userId || "System",
                              r.branchCode || r.branchName || "",
                              r.moduleName,
                              r.action,
                              r.recordType || "",
                              r.recordId || "",
                              r.ipAddress || "",
                              r.oldValues ? JSON.stringify(r.oldValues) : "",
                              r.newValues ? JSON.stringify(r.newValues) : "",
                            ].map(escapeCsv).join(","));
                            const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement("a");
                            link.href = url;
                            link.download = `sims-audit-log-${localDateInput()}.csv`;
                            link.click();
                            URL.revokeObjectURL(url);
                          }}>Export visible CSV</button>
                        </div>
                        <span className="text-xs text-slate-500">
                          {auditLogsQuery.data ? `Showing ${auditLogsQuery.data.items.length} of ${auditLogsQuery.data.total} events (offset ${auditLogsQuery.data.offset})` : "Loading audit history…"}
                        </span>
                      </div>
                    </div>

                    <DataTable headers={["TIMESTAMP", "ACTOR", "MODULE", "ACTION", "RECORD", "BRANCH", "IP ADDRESS", "INSPECT"]} empty={auditLogsQuery.isLoading ? "Loading audit events…" : "No audit events match these filters."}>
                      {(auditLogsQuery.data?.items ?? []).map(item => <tr key={item.auditId}>
                        <td className="whitespace-nowrap text-xs">{new Date(item.createdAt).toLocaleString()}</td>
                        <td>{item.userName || item.userEmail || (item.userId ? `User #${item.userId}` : "Anonymous")}{item.userEmail && item.userName && <small className="record-detail">{item.userEmail}</small>}</td>
                        <td><span className="status-badge">{item.moduleName}</span></td>
                        <td className="strong-cell">{item.action}</td>
                        <td>{item.recordType || "—"}{item.recordId ? ` #${item.recordId}` : ""}</td>
                        <td>{item.branchCode || "—"}</td>
                        <td className="text-xs">{item.ipAddress || "—"}</td>
                        <td><button type="button" className="button button-secondary" onClick={() => setInspectingAuditEvent(item)}>View diff</button></td>
                      </tr>)}
                    </DataTable>

                    {auditLogsQuery.data && auditLogsQuery.data.total > auditLogsQuery.data.limit && (
                      <div className="flex items-center justify-between pt-2">
                        <button type="button" className="button button-secondary" disabled={auditOffset === 0} onClick={() => setAuditOffset(prev => Math.max(0, prev - 50))}>
                          <ChevronLeft size={15} /> Previous
                        </button>
                        <span className="text-xs text-slate-600">
                          Page {Math.floor(auditOffset / 50) + 1} of {Math.ceil(auditLogsQuery.data.total / 50)}
                        </span>
                        <button type="button" className="button button-secondary" disabled={auditOffset + 50 >= auditLogsQuery.data.total} onClick={() => setAuditOffset(prev => prev + 50)}>
                          Next <ChevronRight size={15} />
                        </button>
                      </div>
                    )}
                  </>}

                  {inspectingAuditEvent && <div className="modal-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget) setInspectingAuditEvent(null);
                  }}>
                    <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="audit-inspect-title">
                      <div className="modal-header"><div><div className="eyebrow">AUDIT EVENT #{inspectingAuditEvent.auditId}</div><h2 id="audit-inspect-title">{inspectingAuditEvent.moduleName} · {inspectingAuditEvent.action}</h2><p>{new Date(inspectingAuditEvent.createdAt).toLocaleString()}</p></div>
                        <button className="icon-button" onClick={() => setInspectingAuditEvent(null)} aria-label="Close audit detail dialog"><X size={18} /></button>
                      </div>
                      <div className="record-form space-y-3 text-sm">
                        <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                          <div><b>Actor:</b> {inspectingAuditEvent.userName || inspectingAuditEvent.userEmail || "System / Anonymous"}</div>
                          <div><b>Branch:</b> {inspectingAuditEvent.branchName ? `${inspectingAuditEvent.branchCode} (${inspectingAuditEvent.branchName})` : "Global"}</div>
                          <div><b>Record:</b> {inspectingAuditEvent.recordType || "—"} {inspectingAuditEvent.recordId ? `#${inspectingAuditEvent.recordId}` : ""}</div>
                          <div><b>IP Address:</b> {inspectingAuditEvent.ipAddress || "—"}</div>
                          <div className="col-span-2 break-all"><b>User-Agent:</b> {inspectingAuditEvent.userAgent || "—"}</div>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Previous values (oldValues)</div>
                          <pre className="max-h-40 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">{inspectingAuditEvent.oldValues ? JSON.stringify(inspectingAuditEvent.oldValues, null, 2) : "None"}</pre>
                        </div>
                        <div className="space-y-1">
                          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">New values (newValues)</div>
                          <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">{inspectingAuditEvent.newValues ? JSON.stringify(inspectingAuditEvent.newValues, null, 2) : "None"}</pre>
                        </div>
                        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setInspectingAuditEvent(null)}>Close</button></div>
                      </div>
                    </section>
                  </div>}

                  {editingUserProfile && <div className="modal-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget && !managedUserProfileUpdate.isPending) setEditingUserProfile(null);
                  }}>
                    <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="edit-user-profile-title">
                      <div className="modal-header"><div><div className="eyebrow">USER PROFILE</div><h2 id="edit-user-profile-title">Edit user details</h2></div>
                        <button className="icon-button" onClick={() => setEditingUserProfile(null)} aria-label="Close profile dialog" disabled={managedUserProfileUpdate.isPending}><X size={18} /></button>
                      </div>
                      <form className="record-form" onSubmit={submitUserProfile}>
                        <label>Full name<input value={editingUserProfile.name} onChange={event => setEditingUserProfile({ ...editingUserProfile, name: event.target.value })} maxLength={200} required /></label>
                        <label>Email address<input type="email" value={editingUserProfile.email} onChange={event => setEditingUserProfile({ ...editingUserProfile, email: event.target.value })} maxLength={320} required /></label>
                        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setEditingUserProfile(null)} disabled={managedUserProfileUpdate.isPending}>Cancel</button>
                          <button type="submit" className="button button-primary" disabled={managedUserProfileUpdate.isPending}>{managedUserProfileUpdate.isPending ? "Saving…" : "Save profile"}</button>
                        </div>
                      </form>
                    </section>
                  </div>}

                  {resettingUserPassword && <div className="modal-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget && !managedUserPasswordReset.isPending) setResettingUserPassword(null);
                  }}>
                    <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="reset-user-password-title">
                      <div className="modal-header"><div><div className="eyebrow">PASSWORD RESET</div><h2 id="reset-user-password-title">Set new password</h2><p>{resettingUserPassword.email}</p></div>
                        <button className="icon-button" onClick={() => setResettingUserPassword(null)} aria-label="Close password reset dialog" disabled={managedUserPasswordReset.isPending}><X size={18} /></button>
                      </div>
                      <form className="record-form" onSubmit={submitUserPasswordReset}>
                        <label>New password (min 12 chars)<input type="password" autoComplete="new-password" minLength={12} maxLength={256} value={resettingUserPassword.newPassword} onChange={event => setResettingUserPassword({ ...resettingUserPassword, newPassword: event.target.value })} required /></label>
                        <p className="text-sm text-slate-600">Resetting the password revokes all active login sessions for this user immediately.</p>
                        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setResettingUserPassword(null)} disabled={managedUserPasswordReset.isPending}>Cancel</button>
                          <button type="submit" className="button button-primary" disabled={managedUserPasswordReset.isPending || resettingUserPassword.newPassword.length < 12}>{managedUserPasswordReset.isPending ? "Resetting…" : "Reset password"}</button>
                        </div>
                      </form>
                    </section>
                  </div>}

                  {editingUserAccess && <div className="modal-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget && !managedUserAccessUpdate.isPending) setEditingUserAccess(null);
                  }}>
                    <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="edit-user-access-title">
                      <div className="modal-header"><div><div className="eyebrow">USER ACCESS &amp; PERMISSIONS</div><h2 id="edit-user-access-title">Roles &amp; permission overrides</h2><p>{editingUserAccess.email}</p></div>
                        <button className="icon-button" onClick={() => setEditingUserAccess(null)} aria-label="Close user access dialog" disabled={managedUserAccessUpdate.isPending}><X size={18} /></button>
                      </div>
                      <form className="record-form" onSubmit={submitUserAccess}>
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Replace primary role &amp; branch</p>
                        <div className="form-two">
                          <label>SIMS role<select value={editingUserAccess.roleId} onChange={event => setEditingUserAccess({ ...editingUserAccess, roleId: event.target.value })} required>
                            <option value="" disabled>Choose a role</option>
                            {(administration.data?.roles ?? []).filter(role => role.status && !role.deletedAt).map(role => <option value={role.roleId} key={role.roleId}>{role.roleName}</option>)}
                          </select></label>
                          <label>Branch<select value={editingUserAccess.branchId} onChange={event => setEditingUserAccess({ ...editingUserAccess, branchId: event.target.value })} required>
                            <option value="" disabled>Choose a branch</option>
                            {(administration.data?.branches ?? []).filter(branch => branch.status).map(branch => <option value={branch.id} key={branch.id}>{branch.name}</option>)}
                          </select></label>
                        </div>
                        <button type="submit" className="button button-primary w-full sm:w-auto" disabled={managedUserAccessUpdate.isPending || !editingUserAccess.roleId || !editingUserAccess.branchId}>
                          {managedUserAccessUpdate.isPending ? "Saving…" : "Replace assignments"}
                        </button>
                      </form>
                      <div className="record-form border-t border-slate-200 pt-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Current role assignments ({activeEditingUser?.assignments.length ?? 0})</p>
                        <div className="flex flex-wrap gap-2">
                          {(activeEditingUser?.assignments ?? []).map(a => (
                            <span key={a.userRoleId} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs">
                              {a.roleName} · {a.branchName || "All branches"}
                              <button type="button" className="text-red-600 hover:underline" disabled={managedUserRoleRemove.isPending} onClick={() => managedUserRoleRemove.mutate({ userRoleId: a.userRoleId })}>Remove</button>
                            </span>
                          ))}
                        </div>
                        <div className="form-two">
                          <label>Add role<select value={editingUserAccess.addRoleId} onChange={event => setEditingUserAccess({ ...editingUserAccess, addRoleId: event.target.value })}>
                            {(administration.data?.roles ?? []).filter(r => r.status && !r.deletedAt).map(r => <option key={r.roleId} value={r.roleId}>{r.roleName}</option>)}
                          </select></label>
                          <label>For branch<select value={editingUserAccess.addBranchId} onChange={event => setEditingUserAccess({ ...editingUserAccess, addBranchId: event.target.value })}>
                            <option value="">All branches</option>
                            {(administration.data?.branches ?? []).filter(b => b.status).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                          </select></label>
                        </div>
                        <button type="button" className="button button-secondary w-full sm:w-auto" disabled={managedUserRoleAdd.isPending || !editingUserAccess.addRoleId} onClick={() => managedUserRoleAdd.mutate({
                          userId: editingUserAccess.userId,
                          roleId: Number(editingUserAccess.addRoleId),
                          branchId: editingUserAccess.addBranchId ? Number(editingUserAccess.addBranchId) : null,
                        })}>Add role assignment</button>
                      </div>
                      <div className="record-form border-t border-slate-200 pt-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Direct permission overrides ({activeEditingUser?.permissionOverrides.length ?? 0})</p>
                        <div className="flex flex-wrap gap-2">
                          {(activeEditingUser?.permissionOverrides ?? []).map(ov => (
                            <span key={ov.userPermissionId} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs">
                              <b>{ov.isAllowed ? "ALLOW" : "DENY"}</b> {ov.moduleName}.{ov.actionName} ({ov.branchName || "All"})
                              <button type="button" className="text-slate-600 hover:underline" disabled={managedUserPermissionOverride.isPending} onClick={() => managedUserPermissionOverride.mutate({
                                userId: editingUserAccess.userId,
                                permissionId: ov.permissionId,
                                branchId: ov.branchId,
                                mode: "INHERIT",
                              })}>Clear</button>
                            </span>
                          ))}
                        </div>
                        <div className="form-two">
                          <label>Permission<select value={editingUserAccess.overridePermissionId} onChange={event => setEditingUserAccess({ ...editingUserAccess, overridePermissionId: event.target.value })}>
                            {(administration.data?.permissions ?? []).map(p => <option key={p.permissionId} value={p.permissionId}>{p.moduleName}.{p.actionName} — {p.permissionName}</option>)}
                          </select></label>
                          <label>Branch scope<select value={editingUserAccess.overrideBranchId} onChange={event => setEditingUserAccess({ ...editingUserAccess, overrideBranchId: event.target.value })}>
                            <option value="">All branches</option>
                            {(administration.data?.branches ?? []).filter(b => b.status).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                          </select></label>
                        </div>
                        <div className="form-two">
                          <label>Override rule<select value={editingUserAccess.overrideMode} onChange={event => setEditingUserAccess({ ...editingUserAccess, overrideMode: event.target.value as "ALLOW" | "DENY" | "INHERIT" })}>
                            <option value="ALLOW">ALLOW (explicit grant)</option>
                            <option value="DENY">DENY (explicit block)</option>
                            <option value="INHERIT">INHERIT (remove override)</option>
                          </select></label>
                          <div className="flex items-end">
                            <button type="button" className="button button-secondary w-full" disabled={managedUserPermissionOverride.isPending || !editingUserAccess.overridePermissionId} onClick={() => managedUserPermissionOverride.mutate({
                              userId: editingUserAccess.userId,
                              permissionId: Number(editingUserAccess.overridePermissionId),
                              branchId: editingUserAccess.overrideBranchId ? Number(editingUserAccess.overrideBranchId) : null,
                              mode: editingUserAccess.overrideMode,
                            })}>Apply override</button>
                          </div>
                        </div>
                        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setEditingUserAccess(null)}>Close</button></div>
                      </div>
                    </section>
                  </div>}

                  {editingBranch && <div className="modal-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget && !branchUpdateMutation.isPending) setEditingBranch(null);
                  }}>
                    <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="edit-branch-title">
                      <div className="modal-header"><div><div className="eyebrow">BRANCH CONFIGURATION</div><h2 id="edit-branch-title">Edit {editingBranch.branchCode}</h2></div>
                        <button className="icon-button" onClick={() => setEditingBranch(null)} aria-label="Close branch dialog" disabled={branchUpdateMutation.isPending}><X size={18} /></button>
                      </div>
                      <form className="record-form" onSubmit={submitBranchUpdate}>
                        <div className="form-two">
                          <label>Branch code<input value={editingBranch.branchCode} onChange={event => setEditingBranch({ ...editingBranch, branchCode: event.target.value })} maxLength={50} required /></label>
                          <label>Branch name<input value={editingBranch.branchName} onChange={event => setEditingBranch({ ...editingBranch, branchName: event.target.value })} maxLength={200} required /></label>
                        </div>
                        <div className="form-two">
                          <label>Phone<input value={editingBranch.phone} onChange={event => setEditingBranch({ ...editingBranch, phone: event.target.value })} maxLength={30} /></label>
                          <label>Address<input value={editingBranch.address} onChange={event => setEditingBranch({ ...editingBranch, address: event.target.value })} maxLength={500} /></label>
                        </div>
                        <label className="flex flex-row items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={editingBranch.status} onChange={event => setEditingBranch({ ...editingBranch, status: event.target.checked })} /><span>Branch is active</span></label>
                        <label className="flex flex-row items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={editingBranch.isDefault} onChange={event => setEditingBranch({ ...editingBranch, isDefault: event.target.checked })} /><span>Active default branch</span></label>
                        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setEditingBranch(null)} disabled={branchUpdateMutation.isPending}>Cancel</button>
                          <button type="submit" className="button button-primary" disabled={branchUpdateMutation.isPending}>{branchUpdateMutation.isPending ? "Saving…" : "Save branch"}</button>
                        </div>
                      </form>
                    </section>
                  </div>}

                  {editingTaxRate && <div className="modal-backdrop" onMouseDown={event => {
                    if (event.target === event.currentTarget && !taxRateUpdateMutation.isPending) setEditingTaxRate(null);
                  }}>
                    <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="edit-tax-title">
                      <div className="modal-header"><div><div className="eyebrow">TAX CONFIGURATION</div><h2 id="edit-tax-title">Edit tax rate</h2></div>
                        <button className="icon-button" onClick={() => setEditingTaxRate(null)} aria-label="Close tax dialog" disabled={taxRateUpdateMutation.isPending}><X size={18} /></button>
                      </div>
                      <form className="record-form" onSubmit={submitTaxRateUpdate}>
                        <label>Tax name<input value={editingTaxRate.taxName} onChange={event => setEditingTaxRate({ ...editingTaxRate, taxName: event.target.value })} maxLength={100} required /></label>
                        <div className="form-two">
                          <label>Percentage (%)<input type="number" step="0.001" min="0" max="100" value={editingTaxRate.taxPercentage} onChange={event => setEditingTaxRate({ ...editingTaxRate, taxPercentage: event.target.value })} required /></label>
                          <label>Applies to<select value={editingTaxRate.taxType} onChange={event => setEditingTaxRate({ ...editingTaxRate, taxType: event.target.value as "SALES" | "PURCHASE" | "BOTH" })}>
                            <option value="BOTH">Sales &amp; Purchases</option>
                            <option value="SALES">Sales only</option>
                            <option value="PURCHASE">Purchases only</option>
                          </select></label>
                        </div>
                        <label className="flex flex-row items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={editingTaxRate.status} onChange={event => setEditingTaxRate({ ...editingTaxRate, status: event.target.checked })} /><span>Tax rate is active</span></label>
                        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setEditingTaxRate(null)} disabled={taxRateUpdateMutation.isPending}>Cancel</button>
                          <button type="submit" className="button button-primary" disabled={taxRateUpdateMutation.isPending}>{taxRateUpdateMutation.isPending ? "Saving…" : "Save tax rate"}</button>
                        </div>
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
            {(active === "sales" || active === "purchases") && activeDraftCatalog && <>
              {active === "sales"
                ? <label>Customer<select value={draftPartyId} onChange={event => setDraftPartyId(event.target.value)}><option value="">Walk-in customer</option>{(saleOptions.data?.customers ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
                : <label>Supplier<select value={draftPartyId} onChange={event => setDraftPartyId(event.target.value)} required><option value="">Select supplier</option>{(purchaseOptions.data?.suppliers ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>}
              <div className="space-y-3">
                {draftLines.map((line, index) => {
                  const selectedProduct = activeDraftCatalog.products.find(p => String(p.id) === line.productId);
                  const productVariants = activeDraftCatalog.variants.filter(v => String(v.productId) === line.productId);
                  const compatibleUnits = selectedProduct
                    ? activeDraftCatalog.units.filter(u =>
                      u.id === selectedProduct.unitId
                      || activeDraftCatalog.conversions.some(c =>
                        (c.productId === selectedProduct.id || c.productId === null)
                        && c.fromUnitId === u.id
                        && c.toUnitId === selectedProduct.unitId,
                      ),
                    )
                    : [];
                  const preview = resolveDraftLinePreview(line);
                  return (
                    <fieldset key={index} className="rounded-lg border border-slate-200 p-3 space-y-2">
                      <legend className="px-1 text-xs font-semibold text-slate-600">Line {index + 1}</legend>
                      <label>Product<select value={line.productId} onChange={event => {
                        const nextProductId = event.target.value;
                        const prod = activeDraftCatalog.products.find(p => String(p.id) === nextProductId);
                        setDraftLines(lines => lines.map((item, idx) => idx === index ? {
                          ...item,
                          productId: nextProductId,
                          variantId: "",
                          unitId: prod ? String(prod.unitId) : "",
                        } : item));
                      }} required>
                        <option value="">Select a product</option>
                        {activeDraftCatalog.products.map(row => (
                          <option value={row.id} key={row.id}>{row.sku} · {row.name} · {money(active === "sales" ? row.price : row.cost)}/{row.unitSymbol}</option>
                        ))}
                      </select></label>
                      {productVariants.length > 0 && (
                        <label>Variant (size / color)<select value={line.variantId} onChange={event => setDraftLines(lines => lines.map((item, idx) => idx === index ? { ...item, variantId: event.target.value } : item))}>
                          <option value="">Base product (no variant)</option>
                          {productVariants.map(v => (
                            <option value={v.variantId} key={v.variantId}>{v.variantSku} · {v.variantName} · {money(active === "sales" ? v.sellingPrice : v.purchasePrice)}</option>
                          ))}
                        </select></label>
                      )}
                      <div className="form-two">
                        <label>Unit<select value={line.unitId || (selectedProduct ? String(selectedProduct.unitId) : "")} onChange={event => setDraftLines(lines => lines.map((item, idx) => idx === index ? { ...item, unitId: event.target.value } : item))} disabled={!selectedProduct}>
                          {compatibleUnits.map(u => {
                            const conv = selectedProduct && u.id !== selectedProduct.unitId
                              ? (activeDraftCatalog.conversions.find(c => c.productId === selectedProduct.id && c.fromUnitId === u.id && c.toUnitId === selectedProduct.unitId)
                                ?? activeDraftCatalog.conversions.find(c => c.productId === null && c.fromUnitId === u.id && c.toUnitId === selectedProduct.unitId))
                              : null;
                            return (
                              <option value={u.id} key={u.id}>
                                {u.name} ({u.symbol}){conv ? ` × ${conv.conversionFactor} ${selectedProduct?.unitSymbol}` : ""}
                              </option>
                            );
                          })}
                        </select></label>
                        <label>Quantity<input type="number" step="0.001" min="0.001" value={line.quantity} onChange={event => setDraftLines(lines => lines.map((item, idx) => idx === index ? { ...item, quantity: event.target.value } : item))} required /></label>
                      </div>
                      {preview && <p className="text-xs text-slate-600">Stock impact: {preview.baseQty.toFixed(3)} {preview.baseSymbol} · Line total: {money(preview.lineTotal)}</p>}
                      {draftLines.length > 1 && <button type="button" className="text-xs text-red-700 underline" onClick={() => setDraftLines(lines => lines.filter((_, idx) => idx !== index))}>Remove line</button>}
                    </fieldset>
                  );
                })}
                <button type="button" className="button button-secondary" onClick={() => setDraftLines(lines => [...lines, emptyDocumentLine()])} disabled={draftLines.length >= 100}><Plus size={15} />Add line</button>
              </div>
            </>}
            {active === "expenses" && <>
              <label>Category<select name="categoryId" required defaultValue="">{(expenseOptions.data ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
              <div className="form-two">
                <label>Payee (optional)<select name="payeeContactId" defaultValue=""><option value="">No specific payee</option>{(expensePayeeOptions.data ?? []).map(row => <option value={row.id} key={row.id}>{row.name}</option>)}</select></label>
                <label>Reference (optional)<input name="referenceNumber" maxLength={100} /></label>
              </div>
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
      {variantModalOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !variantCreate.isPending) setVariantModalOpen(false); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="create-variant-title">
          <div className="modal-header"><div><div className="eyebrow">PRODUCT VARIANT</div>
            <h2 id="create-variant-title">Add size / color variant</h2>
            <p>Track stock and pricing separately per size/color combination.</p></div>
            <button className="icon-button" onClick={() => setVariantModalOpen(false)} aria-label="Close variant dialog" disabled={variantCreate.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitVariantCreate}>
            <label>Product<select value={variantProductId} onChange={event => {
              const id = event.target.value;
              setVariantProductId(id);
              const prod = inventory.data?.find(p => String(p.productId) === id);
              if (prod) {
                setVariantPurchasePrice(prod.purchasePrice);
                setVariantSellingPrice(prod.sellingPrice);
              }
            }} required>
              <option value="">Select product</option>
              {(inventory.data ?? []).map(prod => <option value={prod.productId} key={prod.productId}>{prod.sku} · {prod.productName}</option>)}
            </select></label>
            <div className="form-two">
              <label>Size (optional)<input value={variantSize} onChange={event => setVariantSize(event.target.value)} maxLength={64} placeholder="e.g. L, XL, 42" /></label>
              <label>Color (optional)<input value={variantColor} onChange={event => setVariantColor(event.target.value)} maxLength={64} placeholder="e.g. Red, Navy" /></label>
            </div>
            <div className="form-two">
              <label>Variant name (auto if blank)<input value={variantName} onChange={event => setVariantName(event.target.value)} maxLength={150} placeholder="e.g. L / Red" /></label>
              <label>Variant SKU<input value={variantSku} onChange={event => setVariantSku(event.target.value)} maxLength={100} required /></label>
            </div>
            <label>Barcode (optional)<input value={variantBarcode} onChange={event => setVariantBarcode(event.target.value)} maxLength={100} /></label>
            <div className="form-two">
              <label>Purchase price<input type="number" step="0.01" min="0" value={variantPurchasePrice} onChange={event => setVariantPurchasePrice(event.target.value)} required /></label>
              <label>Selling price<input type="number" step="0.01" min="0" value={variantSellingPrice} onChange={event => setVariantSellingPrice(event.target.value)} required /></label>
            </div>
            {variantCreate.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{variantCreate.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setVariantModalOpen(false)} disabled={variantCreate.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={variantCreate.isPending || !variantProductId || !variantSku.trim() || (!variantName.trim() && !variantSize.trim() && !variantColor.trim())}>
                {variantCreate.isPending ? "Saving…" : "Save variant"}
              </button></div>
          </form>
        </section>
      </div>}
      {editingVariant && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !variantUpdate.isPending) setEditingVariant(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="edit-variant-title">
          <div className="modal-header"><div><div className="eyebrow">EDIT VARIANT</div>
            <h2 id="edit-variant-title">Edit {editingVariant.productName}</h2></div>
            <button className="icon-button" onClick={() => setEditingVariant(null)} aria-label="Close edit variant dialog" disabled={variantUpdate.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitVariantUpdate}>
            <div className="form-two">
              <label>Size<input value={editingVariant.sizeLabel} onChange={event => setEditingVariant({ ...editingVariant, sizeLabel: event.target.value })} maxLength={64} /></label>
              <label>Color<input value={editingVariant.colorLabel} onChange={event => setEditingVariant({ ...editingVariant, colorLabel: event.target.value })} maxLength={64} /></label>
            </div>
            <label>Variant name<input value={editingVariant.variantName} onChange={event => setEditingVariant({ ...editingVariant, variantName: event.target.value })} maxLength={150} required /></label>
            <div className="form-two">
              <label>Purchase price<input type="number" step="0.01" min="0" value={editingVariant.purchasePrice} onChange={event => setEditingVariant({ ...editingVariant, purchasePrice: event.target.value })} required /></label>
              <label>Selling price<input type="number" step="0.01" min="0" value={editingVariant.sellingPrice} onChange={event => setEditingVariant({ ...editingVariant, sellingPrice: event.target.value })} required /></label>
            </div>
            <label className="flex items-center gap-2 font-normal text-slate-700">
              <input type="checkbox" checked={editingVariant.status} onChange={event => setEditingVariant({ ...editingVariant, status: event.target.checked })} />
              Active for sales &amp; purchases
            </label>
            {variantUpdate.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{variantUpdate.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setEditingVariant(null)} disabled={variantUpdate.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={variantUpdate.isPending}>
                {variantUpdate.isPending ? "Saving…" : "Save changes"}
              </button></div>
          </form>
        </section>
      </div>}
      {conversionModalOpen && inventoryOptions.data && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !conversionCreate.isPending) setConversionModalOpen(false); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="create-conversion-title">
          <div className="modal-header"><div><div className="eyebrow">UNIT CONVERSION</div>
            <h2 id="create-conversion-title">Add pack / unit conversion</h2>
            <p>Example: 1 Carton = 24 Pieces, or 1 Dozen = 12 Pieces.</p></div>
            <button className="icon-button" onClick={() => setConversionModalOpen(false)} aria-label="Close conversion dialog" disabled={conversionCreate.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitConversionCreate}>
            <label>Scope<select value={convProductId} onChange={event => {
              const id = event.target.value;
              setConvProductId(id);
              const prod = inventory.data?.find(p => String(p.productId) === id);
              if (prod) setConvToUnitId(String(prod.unitId));
            }}>
              <option value="">Global (all products with matching base unit)</option>
              {(inventory.data ?? []).map(prod => <option value={prod.productId} key={prod.productId}>{prod.sku} · {prod.productName} (base: {prod.unitSymbol})</option>)}
            </select></label>
            <div className="form-two">
              <label>Pack unit (from)<select value={convFromUnitId} onChange={event => setConvFromUnitId(event.target.value)} required>
                <option value="">Select unit</option>
                {inventoryOptions.data.units.map(u => <option value={u.id} key={u.id}>{u.name} ({u.symbol})</option>)}
              </select></label>
              <label>Base unit (to)<select value={convToUnitId} onChange={event => setConvToUnitId(event.target.value)} disabled={Boolean(convProductId)} required>
                <option value="">Select unit</option>
                {inventoryOptions.data.units.map(u => <option value={u.id} key={u.id}>{u.name} ({u.symbol})</option>)}
              </select></label>
            </div>
            <label>Conversion factor (base units per 1 pack unit)<input type="text" inputMode="decimal" value={convFactor} onChange={event => setConvFactor(event.target.value)} maxLength={16} required /></label>
            {conversionCreate.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{conversionCreate.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setConversionModalOpen(false)} disabled={conversionCreate.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={conversionCreate.isPending || !convFromUnitId || !convToUnitId || convFromUnitId === convToUnitId}>
                {conversionCreate.isPending ? "Saving…" : "Save conversion"}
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
      {cancellingDocument && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !cancelPending) setCancellingDocument(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-document-title">
          <div className="modal-header"><div><div className="eyebrow">{cancellingDocument.type === "sale" ? "SALES CANCELLATION" : "PURCHASE CANCELLATION"}</div>
            <h2 id="cancel-document-title">Cancel {cancellingDocument.type === "sale" ? "sales" : "purchase"} invoice</h2>
            <p>{cancellingDocument.invoiceNumber} · {cancellingDocument.contactName}<br />{cancellingDocument.status === "DRAFT" ? "This draft has no stock or accounting impact." : "Finalized cancellations post a reversal journal and reverse stock movements atomically."}</p></div>
            <button className="icon-button" onClick={() => setCancellingDocument(null)} aria-label="Close cancellation dialog" disabled={cancelPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitCancel}>
            {cancellingDocument.status !== "DRAFT" && <label>Cancellation date<input type="date" value={cancelDate} onChange={event => setCancelDate(event.target.value)} required /></label>}
            {cancellingDocument.status !== "DRAFT" && !cancelDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            <label>Reason<input value={cancelReason} onChange={event => setCancelReason(event.target.value)} maxLength={255} required /></label>
            {cancelError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{cancelError.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setCancellingDocument(null)} disabled={cancelPending}>Keep invoice</button>
              <button type="submit" className="button button-primary" disabled={cancelPending || !cancelReason.trim() || !cancelDateValid}>
                {cancelPending ? "Cancelling…" : "Confirm cancellation"}
              </button></div>
          </form>
        </section>
      </div>}
      {returningDocument && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !returnPending) setReturningDocument(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="return-document-title">
          <div className="modal-header"><div><div className="eyebrow">{returningDocument.type === "sale" ? "SALES RETURN" : "PURCHASE RETURN"}</div>
            <h2 id="return-document-title">Return {returningDocument.type === "sale" ? "sales" : "purchase"} items</h2>
            <p>{returningDocument.invoiceNumber} · {returningDocument.contactName}</p></div>
            <button className="icon-button" onClick={() => setReturningDocument(null)} aria-label="Close return dialog" disabled={returnPending}><X size={18} /></button>
          </div>
          {(returningDocument.type === "sale" ? saleReturnableItems.isLoading : purchaseReturnableItems.isLoading)
            ? <div className="table-empty" role="status">Loading returnable items…</div>
            : returnLinesDraft.length === 0
              ? <div className="table-empty"><b>No returnable items left</b><small>Every line on this invoice has already been returned.</small></div>
              : <form className="record-form" onSubmit={submitReturn}>
                <div className="form-two">
                  <label>Return date<input type="date" value={returnDate} onChange={event => setReturnDate(event.target.value)} required /></label>
                  <label>Reason<input value={returnReason} onChange={event => setReturnReason(event.target.value)} maxLength={255} required /></label>
                </div>
                {!returnDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
                <div className="space-y-3">
                  {returnLinesDraft.map((line, index) => (
                    <fieldset key={line.itemId} className="rounded-lg border border-slate-200 p-3">
                      <legend className="px-1 text-xs font-semibold text-slate-600">{line.label}</legend>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label>Return qty (max {line.remaining})<input type="text" inputMode="decimal" value={line.quantity} onChange={event => setReturnLinesDraft(lines => lines.map((item, idx) => idx === index ? { ...item, quantity: event.target.value } : item))} maxLength={16} /></label>
                        <div className="flex flex-col justify-center text-sm text-slate-600">
                          <span>Unit {returningDocument.type === "sale" ? "price" : "cost"}: {money(line.unitPrice)}</span>
                          {returningDocument.type === "sale" && (
                            <label className="mt-1 flex items-center gap-2 font-normal text-slate-700">
                              <input type="checkbox" checked={line.restock} onChange={event => setReturnLinesDraft(lines => lines.map((item, idx) => idx === index ? { ...item, restock: event.target.checked } : item))} />
                              Restock to warehouse
                            </label>
                          )}
                        </div>
                      </div>
                    </fieldset>
                  ))}
                </div>
                {returnError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{returnError.message}</p>}
                <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setReturningDocument(null)} disabled={returnPending}>Cancel</button>
                  <button type="submit" className="button button-primary" disabled={returnPending || !returnDateValid || !returnReason.trim() || selectedReturnLines.length === 0}>
                    {returnPending ? "Posting return…" : "Post return"}
                  </button></div>
              </form>}
        </section>
      </div>}
      {refundTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !refundPending) setRefundTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="refund-title">
          <div className="modal-header"><div><div className="eyebrow">{refundTarget.type === "sale" ? "CUSTOMER REFUND" : "SUPPLIER REFUND"}</div>
            <h2 id="refund-title">{refundTarget.type === "sale" ? "Issue customer refund" : "Receive supplier refund"}</h2>
            <p>{refundTarget.returnNumber} ({refundTarget.invoiceNumber}) · {refundTarget.contactName}<br />Available refundable balance: {money(refundTarget.availableRefund)}</p></div>
            <button className="icon-button" onClick={() => setRefundTarget(null)} aria-label="Close refund dialog" disabled={refundPending}><X size={18} /></button>
          </div>
          {!activeRefundOptions || activeRefundOptions.accounts.length === 0 || activeRefundOptions.methods.length === 0
            ? <div className="table-empty" role="alert"><b>Refund setup incomplete</b><small>Configure an active cash or bank account and payment method first.</small></div>
            : <form className="record-form" onSubmit={submitRefund}>
              <label>Amount<input type="text" inputMode="decimal" value={refundAmount} onChange={event => setRefundAmount(event.target.value)} maxLength={16} required /></label>
              {refundAmount !== "" && !refundAmountValid && <p className="text-sm text-red-700" role="alert">Enter a positive amount up to {money(refundTarget.availableRefund)}.</p>}
              <label>Refund date<input type="date" value={refundDate} onChange={event => setRefundDate(event.target.value)} required /></label>
              {!refundDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
              <label>Cash or bank account<select value={refundAccountId} onChange={event => setRefundAccountId(event.target.value)} required>
                <option value="">Select an account</option>{activeRefundOptions.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountName} · {account.accountType}</option>)}
              </select></label>
              <label>Payment method<select value={refundMethodId} onChange={event => setRefundMethodId(event.target.value)} required>
                <option value="">Select a method</option>{activeRefundOptions.methods.map(method => <option value={method.paymentMethodId} key={method.paymentMethodId}>{method.methodName}</option>)}
              </select></label>
              <label>Reference number<input value={refundReference} onChange={event => setRefundReference(event.target.value)} maxLength={100} /></label>
              {refundError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{refundError.message}</p>}
              <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setRefundTarget(null)} disabled={refundPending}>Cancel</button>
                <button type="submit" className="button button-primary" disabled={refundPending || !refundAmountValid || !refundDateValid}>
                  {refundPending ? "Posting refund…" : refundTarget.type === "sale" ? "Post customer refund" : "Post supplier refund"}
                </button></div>
            </form>}
        </section>
      </div>}
      {noteTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !noteApplyPending) setNoteTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="apply-note-title">
          <div className="modal-header"><div><div className="eyebrow">{noteTarget.type === "credit" ? "CREDIT NOTE" : "DEBIT NOTE"}</div>
            <h2 id="apply-note-title">Apply {noteTarget.noteNumber}</h2>
            <p>{noteTarget.contactName} · Available amount: {money(noteTarget.availableAmount)}</p></div>
            <button className="icon-button" onClick={() => setNoteTarget(null)} aria-label="Close note application dialog" disabled={noteApplyPending}><X size={18} /></button>
          </div>
          {eligibleNoteInvoices.length === 0
            ? <div className="table-empty"><b>No eligible open invoices</b><small>Create and finalize another invoice for {noteTarget.contactName} with a due balance of at least {money(noteTarget.availableAmount)}.</small></div>
            : <form className="record-form" onSubmit={submitNoteApply}>
              <label>Target invoice<select value={noteTargetInvoiceId} onChange={event => setNoteTargetInvoiceId(event.target.value)} required>
                <option value="">Select an invoice</option>
                {eligibleNoteInvoices.map(inv => <option value={inv.id} key={inv.id}>{inv.number} · Due {money(inv.due)}</option>)}
              </select></label>
              {noteApplyError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{noteApplyError.message}</p>}
              <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setNoteTarget(null)} disabled={noteApplyPending}>Cancel</button>
                <button type="submit" className="button button-primary" disabled={noteApplyPending || !noteTargetInvoiceId}>
                  {noteApplyPending ? "Applying…" : "Apply note"}
                </button></div>
            </form>}
        </section>
      </div>}
      {expenseActionTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !expenseActionPending) setExpenseActionTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="expense-action-title">
          <div className="modal-header"><div>
            <div className="eyebrow">EXPENSE {expenseActionTarget.mode.toUpperCase()}</div>
            <h2 id="expense-action-title">{expenseActionTarget.mode === "approve" ? "Approve and post expense" : expenseActionTarget.mode === "reject" ? "Reject expense" : "Cancel expense"}</h2>
            <p>{expenseActionTarget.expenseNumber} · {money(expenseActionTarget.totalAmount)}<br />{expenseActionTarget.mode === "approve"
              ? "Posts debit to Operating Expenses (6000) and credit to Accounts Payable (2000)."
              : expenseActionTarget.mode === "cancel" && expenseActionTarget.approvalStatus === "APPROVED"
                ? "Posts a reversal journal for this approved expense."
                : "No accounting entry will be posted."}</p>
          </div><button className="icon-button" onClick={() => setExpenseActionTarget(null)} aria-label="Close expense dialog" disabled={expenseActionPending}><X size={18} /></button></div>
          <form className="record-form" onSubmit={submitExpenseAction}>
            {expenseActionNeedsDate && <label>{expenseActionTarget.mode === "approve" ? "Posting date" : "Cancellation date"}<input type="date" value={expenseActionDate} onChange={event => setExpenseActionDate(event.target.value)} required /></label>}
            {expenseActionNeedsDate && !expenseActionDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            {expenseActionTarget.mode !== "approve" && <label>Reason<input value={expenseActionReason} onChange={event => setExpenseActionReason(event.target.value)} maxLength={255} required /></label>}
            {expenseActionError && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{expenseActionError.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setExpenseActionTarget(null)} disabled={expenseActionPending}>Close</button>
              <button type="submit" className="button button-primary" disabled={expenseActionPending || !expenseActionDateValid || (expenseActionTarget.mode !== "approve" && !expenseActionReason.trim())}>
                {expenseActionPending ? "Processing…" : expenseActionTarget.mode === "approve" ? "Approve & post" : expenseActionTarget.mode === "reject" ? "Confirm reject" : "Confirm cancel"}
              </button></div>
          </form>
        </section>
      </div>}
      {expensePayTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !expensePay.isPending) setExpensePayTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="expense-pay-title">
          <div className="modal-header"><div><div className="eyebrow">EXPENSE PAYMENT</div>
            <h2 id="expense-pay-title">Pay expense</h2>
            <p>{expensePayTarget.expenseNumber} · {expensePayTarget.description}<br />Remaining balance: {money(expensePayTarget.dueAmount)}</p></div>
            <button className="icon-button" onClick={() => setExpensePayTarget(null)} aria-label="Close expense payment dialog" disabled={expensePay.isPending}><X size={18} /></button>
          </div>
          {!expensePaymentOptions.data || expensePaymentOptions.data.accounts.length === 0 || expensePaymentOptions.data.methods.length === 0
            ? <div className="table-empty" role="alert"><b>Payment setup incomplete</b><small>Configure an active cash or bank account and payment method first.</small></div>
            : <form className="record-form" onSubmit={submitExpensePay}>
              <label>Amount<input type="text" inputMode="decimal" value={expensePayAmount} onChange={event => setExpensePayAmount(event.target.value)} maxLength={16} required /></label>
              {expensePayAmount !== "" && !expensePayAmountValid && <p className="text-sm text-red-700" role="alert">Enter a positive amount up to {money(expensePayTarget.dueAmount)}.</p>}
              <label>Payment date<input type="date" value={expensePayDate} onChange={event => setExpensePayDate(event.target.value)} required /></label>
              {!expensePayDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
              <label>Cash or bank account<select value={expensePayAccountId} onChange={event => setExpensePayAccountId(event.target.value)} required>
                <option value="">Select an account</option>{expensePaymentOptions.data.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountName} · {account.accountType}</option>)}
              </select></label>
              <label>Payment method<select value={expensePayMethodId} onChange={event => setExpensePayMethodId(event.target.value)} required>
                <option value="">Select a method</option>{expensePaymentOptions.data.methods.map(method => <option value={method.paymentMethodId} key={method.paymentMethodId}>{method.methodName}</option>)}
              </select></label>
              <label>Reference number<input value={expensePayReference} onChange={event => setExpensePayReference(event.target.value)} maxLength={100} /></label>
              {expensePay.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{expensePay.error.message}</p>}
              <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setExpensePayTarget(null)} disabled={expensePay.isPending}>Cancel</button>
                <button type="submit" className="button button-primary" disabled={expensePay.isPending || !expensePayAmountValid || !expensePayDateValid}>
                  {expensePay.isPending ? "Posting payment…" : "Post expense payment"}
                </button></div>
            </form>}
        </section>
      </div>}
      {transferModalOpen && accountTransferOptions.data && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !accountTransferCreate.isPending) setTransferModalOpen(false); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="account-transfer-title">
          <div className="modal-header"><div><div className="eyebrow">ACCOUNT TRANSFER</div>
            <h2 id="account-transfer-title">Transfer between cash &amp; bank accounts</h2>
            <p>Posts a balanced journal debiting the destination account and crediting the source account.</p></div>
            <button className="icon-button" onClick={() => setTransferModalOpen(false)} aria-label="Close transfer dialog" disabled={accountTransferCreate.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitAccountTransfer}>
            <div className="form-two">
              <label>From account<select value={transferFromId} onChange={event => setTransferFromId(event.target.value)} required>
                <option value="">Select source</option>
                {accountTransferOptions.data.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountName} ({money(account.currentBalance)})</option>)}
              </select></label>
              <label>To account<select value={transferToId} onChange={event => setTransferToId(event.target.value)} required>
                <option value="">Select destination</option>
                {accountTransferOptions.data.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountName} ({money(account.currentBalance)})</option>)}
              </select></label>
            </div>
            {transferFromId && transferToId && transferFromId === transferToId && <p className="text-sm text-red-700" role="alert">Choose two different accounts.</p>}
            <div className="form-two">
              <label>Amount<input type="text" inputMode="decimal" value={transferAmount} onChange={event => setTransferAmount(event.target.value)} maxLength={16} required /></label>
              <label>Transfer date<input type="date" value={transferDate} onChange={event => setTransferDate(event.target.value)} required /></label>
            </div>
            {transferAmount !== "" && !transferAmountValid && <p className="text-sm text-red-700" role="alert">Enter a positive amount up to {selectedTransferFrom ? money(selectedTransferFrom.currentBalance) : "the source balance"}.</p>}
            {!transferDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            <label>Reference (optional)<input value={transferReference} onChange={event => setTransferReference(event.target.value)} maxLength={100} /></label>
            <label>Description (optional)<input value={transferDescription} onChange={event => setTransferDescription(event.target.value)} maxLength={255} /></label>
            {accountTransferCreate.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{accountTransferCreate.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setTransferModalOpen(false)} disabled={accountTransferCreate.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={accountTransferCreate.isPending || !transferAccountsValid || !transferAmountValid || !transferDateValid}>
                {accountTransferCreate.isPending ? "Posting transfer…" : "Post transfer"}
              </button></div>
          </form>
        </section>
      </div>}
      {cancelTransferTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !accountTransferCancel.isPending) setCancelTransferTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-transfer-title">
          <div className="modal-header"><div><div className="eyebrow">TRANSFER CANCELLATION</div>
            <h2 id="cancel-transfer-title">Cancel transfer {cancelTransferTarget.referenceNumber}</h2>
            <p>{cancelTransferTarget.fromAccountName} → {cancelTransferTarget.toAccountName} · {money(cancelTransferTarget.amount)}<br />Posts a reversal journal and restores both account balances.</p></div>
            <button className="icon-button" onClick={() => setCancelTransferTarget(null)} aria-label="Close cancel transfer dialog" disabled={accountTransferCancel.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitCancelTransfer}>
            <label>Cancellation date<input type="date" value={cancelTransferDate} onChange={event => setCancelTransferDate(event.target.value)} required /></label>
            {!cancelTransferDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            <label>Reason<input value={cancelTransferReason} onChange={event => setCancelTransferReason(event.target.value)} maxLength={255} required /></label>
            {accountTransferCancel.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{accountTransferCancel.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setCancelTransferTarget(null)} disabled={accountTransferCancel.isPending}>Keep transfer</button>
              <button type="submit" className="button button-primary" disabled={accountTransferCancel.isPending || !cancelTransferDateValid || !cancelTransferReason.trim()}>
                {accountTransferCancel.isPending ? "Reversing…" : "Confirm cancellation"}
              </button></div>
          </form>
        </section>
      </div>}
      {capitalModalType && capitalOptions.data && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !capitalPost.isPending) setCapitalModalType(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="capital-entry-title">
          <div className="modal-header"><div>
            <div className="eyebrow">{capitalModalType === "INVESTMENT" ? "OWNER CAPITAL" : "OWNER WITHDRAWAL"}</div>
            <h2 id="capital-entry-title">{capitalModalType === "INVESTMENT" ? "Record capital investment" : "Record owner withdrawal"}</h2>
            <p>{capitalModalType === "INVESTMENT"
              ? "Posts debit to Cash/Bank GL and credit to Equity GL."
              : "Posts debit to Equity GL and credit to Cash/Bank GL."}</p>
          </div><button className="icon-button" onClick={() => setCapitalModalType(null)} aria-label="Close capital dialog" disabled={capitalPost.isPending}><X size={18} /></button></div>
          <form className="record-form" onSubmit={submitCapitalEntry}>
            <div className="form-two">
              <label>Cash or bank account<select value={capitalAccountId} onChange={event => setCapitalAccountId(event.target.value)} required>
                <option value="">Select account</option>
                {capitalOptions.data.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountName} ({money(account.currentBalance)})</option>)}
              </select></label>
              <label>Equity account<select value={capitalEquityId} onChange={event => setCapitalEquityId(event.target.value)} required>
                <option value="">Select equity account</option>
                {capitalOptions.data.equityAccounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountCode} · {account.accountName}</option>)}
              </select></label>
            </div>
            <div className="form-two">
              <label>Amount<input type="text" inputMode="decimal" value={capitalAmount} onChange={event => setCapitalAmount(event.target.value)} maxLength={16} required /></label>
              <label>Date<input type="date" value={capitalDate} onChange={event => setCapitalDate(event.target.value)} required /></label>
            </div>
            {capitalAmount !== "" && !capitalAmountValid && <p className="text-sm text-red-700" role="alert">
              {capitalModalType === "DRAWING"
                ? `Enter a positive amount up to ${selectedCapitalAccount ? money(selectedCapitalAccount.currentBalance) : "the account balance"}.`
                : "Enter a positive amount with up to 2 decimal places."}
            </p>}
            {!capitalDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            <label>Reference (optional)<input value={capitalReference} onChange={event => setCapitalReference(event.target.value)} maxLength={100} /></label>
            <label>Description (optional)<input value={capitalDescription} onChange={event => setCapitalDescription(event.target.value)} maxLength={255} /></label>
            {capitalPost.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{capitalPost.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setCapitalModalType(null)} disabled={capitalPost.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={capitalPost.isPending || !capitalAccountId || !capitalEquityId || !capitalAmountValid || !capitalDateValid}>
                {capitalPost.isPending ? "Posting…" : capitalModalType === "INVESTMENT" ? "Post investment" : "Post withdrawal"}
              </button></div>
          </form>
        </section>
      </div>}
      {cancelCapitalTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !capitalCancel.isPending) setCancelCapitalTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-capital-title">
          <div className="modal-header"><div><div className="eyebrow">CAPITAL CANCELLATION</div>
            <h2 id="cancel-capital-title">Cancel {cancelCapitalTarget.entryNumber}</h2>
            <p>{cancelCapitalTarget.entryType} · {cancelCapitalTarget.accountName} · {money(cancelCapitalTarget.amount)}<br />Posts a reversal journal and restores the account balance.</p></div>
            <button className="icon-button" onClick={() => setCancelCapitalTarget(null)} aria-label="Close cancel capital dialog" disabled={capitalCancel.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitCancelCapital}>
            <label>Cancellation date<input type="date" value={cancelCapitalDate} onChange={event => setCancelCapitalDate(event.target.value)} required /></label>
            {!cancelCapitalDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            <label>Reason<input value={cancelCapitalReason} onChange={event => setCancelCapitalReason(event.target.value)} maxLength={255} required /></label>
            {capitalCancel.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{capitalCancel.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setCancelCapitalTarget(null)} disabled={capitalCancel.isPending}>Keep entry</button>
              <button type="submit" className="button button-primary" disabled={capitalCancel.isPending || !cancelCapitalDateValid || !cancelCapitalReason.trim()}>
                {capitalCancel.isPending ? "Reversing…" : "Confirm cancellation"}
              </button></div>
          </form>
        </section>
      </div>}
      {openRegisterModal && registerOptions.data && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !registerOpenMutation.isPending) setOpenRegisterModal(false); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="open-register-title">
          <div className="modal-header"><div><div className="eyebrow">CASH REGISTER</div>
            <h2 id="open-register-title">Open cash register session</h2>
            <p>Record the starting drawer balance for an active financial account.</p></div>
            <button className="icon-button" onClick={() => setOpenRegisterModal(false)} aria-label="Close open register dialog" disabled={registerOpenMutation.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitOpenRegister}>
            <label>Financial account<select value={registerAccountId} onChange={event => {
              const id = event.target.value;
              setRegisterAccountId(id);
              const found = registerOptions.data.accounts.find(a => String(a.accountId) === id);
              if (found) setRegisterOpeningBalance(found.currentBalance);
            }} required>
              <option value="">Select an account</option>
              {registerOptions.data.accounts.filter(a => !a.hasOpenSession).map(account => (
                <option value={account.accountId} key={account.accountId}>{account.accountName} (Book: {money(account.currentBalance)})</option>
              ))}
            </select></label>
            <label>Opening counted balance<input type="text" inputMode="decimal" value={registerOpeningBalance} onChange={event => setRegisterOpeningBalance(event.target.value)} maxLength={16} required /></label>
            {registerOpeningBalance !== "" && !openingBalanceValid && <p className="text-sm text-red-700" role="alert">Enter a non-negative amount with up to 2 decimal places.</p>}
            {registerOpenMutation.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{registerOpenMutation.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setOpenRegisterModal(false)} disabled={registerOpenMutation.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={registerOpenMutation.isPending || !registerAccountId || !openingBalanceValid}>
                {registerOpenMutation.isPending ? "Opening…" : "Open register"}
              </button></div>
          </form>
        </section>
      </div>}
      {closeRegisterTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !registerCloseMutation.isPending) setCloseRegisterTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="close-register-title">
          <div className="modal-header"><div><div className="eyebrow">CASH REGISTER</div>
            <h2 id="close-register-title">Close {closeRegisterTarget.accountName}</h2>
            <p>Opening count: {money(closeRegisterTarget.openingBalance)} · Recorded book balance: {money(closeRegisterTarget.expectedBalance)}</p></div>
            <button className="icon-button" onClick={() => setCloseRegisterTarget(null)} aria-label="Close register dialog" disabled={registerCloseMutation.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitCloseRegister}>
            <label>Closing counted balance<input type="text" inputMode="decimal" value={registerClosingBalance} onChange={event => setRegisterClosingBalance(event.target.value)} maxLength={16} required /></label>
            {registerClosingBalance !== "" && !closingBalanceValid && <p className="text-sm text-red-700" role="alert">Enter a non-negative amount with up to 2 decimal places.</p>}
            {registerCloseVariance !== null && (
              <p className={`text-sm ${registerCloseVariance === 0n ? "text-emerald-700" : "text-amber-800"}`} aria-live="polite">
                Variance vs. book balance: {registerCloseVariance < 0n ? "-" : ""}{money(Number(registerCloseVariance < 0n ? -registerCloseVariance : registerCloseVariance) / 100)}
              </p>
            )}
            <label className="flex items-center gap-2 font-normal text-slate-700">
              <input type="checkbox" checked={registerForceClose} onChange={event => setRegisterForceClose(event.target.checked)} disabled={closeRegisterTarget.openedByUserId !== me.data?.id && me.data?.role !== "admin"} />
              Force close session
            </label>
            <label>Notes (optional)<input value={registerCloseNotes} onChange={event => setRegisterCloseNotes(event.target.value)} maxLength={255} /></label>
            {registerCloseMutation.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{registerCloseMutation.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setCloseRegisterTarget(null)} disabled={registerCloseMutation.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={registerCloseMutation.isPending || !closingBalanceValid}>
                {registerCloseMutation.isPending ? "Closing…" : registerForceClose ? "Force close register" : "Close register"}
              </button></div>
          </form>
        </section>
      </div>}
      {entryModalType && daybookEntryOptions.data && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !daybookEntryPost.isPending) setEntryModalType(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="daybook-entry-title">
          <div className="modal-header"><div>
            <div className="eyebrow">{entryModalType === "RECEIPT" ? "CASH RECEIPT" : "CASH PAYMENT"}</div>
            <h2 id="daybook-entry-title">{entryModalType === "RECEIPT" ? "Record cash / bank receipt" : "Record cash / bank payment"}</h2>
            <p>{entryModalType === "RECEIPT"
              ? "Posts debit to Cash/Bank GL and credit to the selected offset ledger account."
              : "Posts debit to the selected offset ledger account and credit to Cash/Bank GL."}</p>
          </div><button className="icon-button" onClick={() => setEntryModalType(null)} aria-label="Close entry dialog" disabled={daybookEntryPost.isPending}><X size={18} /></button></div>
          <form className="record-form" onSubmit={submitDaybookEntry}>
            <div className="form-two">
              <label>Cash or bank account<select value={entryAccountId} onChange={event => {
                const nextId = event.target.value;
                setEntryAccountId(nextId);
                const acct = daybookEntryOptions.data.accounts.find(a => String(a.accountId) === nextId);
                if (acct && String(acct.glAccountId) === entryOffsetGlId) {
                  const alt = daybookEntryOptions.data.glAccounts.find(gl => gl.accountId !== acct.glAccountId);
                  setEntryOffsetGlId(String(alt?.accountId ?? ""));
                }
              }} required>
                <option value="">Select account</option>
                {daybookEntryOptions.data.accounts.map(account => <option value={account.accountId} key={account.accountId}>{account.accountName} ({money(account.currentBalance)})</option>)}
              </select></label>
              <label>Offset ledger account<select value={entryOffsetGlId} onChange={event => setEntryOffsetGlId(event.target.value)} required>
                <option value="">Select ledger account</option>
                {entryOffsetOptions.map(gl => <option value={gl.accountId} key={gl.accountId}>{gl.accountCode} · {gl.accountName}</option>)}
              </select></label>
            </div>
            <div className="form-two">
              <label>Amount<input type="text" inputMode="decimal" value={entryAmount} onChange={event => setEntryAmount(event.target.value)} maxLength={16} required /></label>
              <label>Date<input type="date" value={entryDate} onChange={event => setEntryDate(event.target.value)} required /></label>
            </div>
            {entryAmount !== "" && !entryAmountValid && <p className="text-sm text-red-700" role="alert">
              {entryModalType === "PAYMENT"
                ? `Enter a positive amount up to ${selectedDaybookAccount ? money(selectedDaybookAccount.currentBalance) : "the account balance"}.`
                : "Enter a positive amount with up to 2 decimal places."}
            </p>}
            {!entryDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            <div className="form-two">
              <label>Contact (optional)<select value={entryContactId} onChange={event => setEntryContactId(event.target.value)}>
                <option value="">None</option>
                {daybookEntryOptions.data.contacts.map(contact => <option value={contact.contactId} key={contact.contactId}>{contact.contactName}</option>)}
              </select></label>
              <label>Reference (optional)<input value={entryReference} onChange={event => setEntryReference(event.target.value)} maxLength={100} /></label>
            </div>
            <label>Description<input value={entryDescription} onChange={event => setEntryDescription(event.target.value)} maxLength={255} required /></label>
            {daybookEntryPost.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{daybookEntryPost.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setEntryModalType(null)} disabled={daybookEntryPost.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={daybookEntryPost.isPending || !entryAccountId || !entryOffsetGlId || !entryDescription.trim() || !entryAmountValid || !entryDateValid}>
                {daybookEntryPost.isPending ? "Posting…" : entryModalType === "RECEIPT" ? "Post receipt" : "Post payment"}
              </button></div>
          </form>
        </section>
      </div>}
      {cancelEntryTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !daybookEntryCancel.isPending) setCancelEntryTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-entry-title">
          <div className="modal-header"><div><div className="eyebrow">DAY BOOK CANCELLATION</div>
            <h2 id="cancel-entry-title">Cancel {cancelEntryTarget.entryNumber}</h2>
            <p>{cancelEntryTarget.entryType} · {cancelEntryTarget.accountName} · {money(cancelEntryTarget.amount)}<br />Posts a reversal journal and restores the account balance.</p></div>
            <button className="icon-button" onClick={() => setCancelEntryTarget(null)} aria-label="Close cancel entry dialog" disabled={daybookEntryCancel.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={submitCancelEntry}>
            <label>Cancellation date<input type="date" value={cancelEntryDate} onChange={event => setCancelEntryDate(event.target.value)} required /></label>
            {!cancelEntryDateValid && <p className="text-sm text-amber-800" role="status">Choose a date in an open accounting period.</p>}
            <label>Reason<input value={cancelEntryReason} onChange={event => setCancelEntryReason(event.target.value)} maxLength={255} required /></label>
            {daybookEntryCancel.error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{daybookEntryCancel.error.message}</p>}
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setCancelEntryTarget(null)} disabled={daybookEntryCancel.isPending}>Keep entry</button>
              <button type="submit" className="button button-primary" disabled={daybookEntryCancel.isPending || !cancelEntryDateValid || !cancelEntryReason.trim()}>
                {daybookEntryCancel.isPending ? "Reversing…" : "Confirm cancellation"}
              </button></div>
          </form>
        </section>
      </div>}
      {posOpenModal && posOptions.data && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !posOpenSessionMutation.isPending) setPosOpenModal(false); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="pos-open-title">
          <div className="modal-header"><div><div className="eyebrow">POS SESSION</div>
            <h2 id="pos-open-title">Open POS session</h2>
            <p>Select a warehouse and count starting drawer cash.</p></div>
            <button className="icon-button" onClick={() => setPosOpenModal(false)} aria-label="Close POS open dialog" disabled={posOpenSessionMutation.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={event => {
            event.preventDefault();
            if (!posWarehouseId) return;
            posOpenSessionMutation.mutate({ warehouseId: Number(posWarehouseId), openingCash: posOpeningCash });
          }}>
            <label>Warehouse<select value={posWarehouseId} onChange={event => setPosWarehouseId(event.target.value)} required>
              <option value="">Select warehouse</option>
              {posOptions.data.warehouses.map(w => <option value={w.warehouseId} key={w.warehouseId}>{w.warehouseCode} · {w.warehouseName}</option>)}
            </select></label>
            <label>Opening cash<input type="text" inputMode="decimal" value={posOpeningCash} onChange={event => setPosOpeningCash(event.target.value)} maxLength={16} required /></label>
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setPosOpenModal(false)} disabled={posOpenSessionMutation.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={posOpenSessionMutation.isPending || !posWarehouseId}>
                {posOpenSessionMutation.isPending ? "Opening…" : "Start POS session"}
              </button></div>
          </form>
        </section>
      </div>}
      {posCashModalType && posActiveSession.data && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !posCashMovementMutation.isPending) setPosCashModalType(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="pos-cash-title">
          <div className="modal-header"><div><div className="eyebrow">POS DRAWER</div>
            <h2 id="pos-cash-title">{posCashModalType === "CASH_IN" ? "Record drawer cash in" : "Record drawer cash out"}</h2>
            <p>Session #{posActiveSession.data.sessionId} · Expected cash: {money(posActiveSession.data.expectedCash)}</p></div>
            <button className="icon-button" onClick={() => setPosCashModalType(null)} aria-label="Close drawer dialog" disabled={posCashMovementMutation.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={event => {
            event.preventDefault();
            if (!posCashAmount || !posCashNotes.trim()) return;
            posCashMovementMutation.mutate({
              sessionId: posActiveSession.data!.sessionId,
              movementType: posCashModalType,
              amount: posCashAmount,
              notes: posCashNotes.trim(),
            });
          }}>
            <label>Amount<input type="text" inputMode="decimal" value={posCashAmount} onChange={event => setPosCashAmount(event.target.value)} maxLength={16} required /></label>
            <label>Reason / notes<input value={posCashNotes} onChange={event => setPosCashNotes(event.target.value)} maxLength={255} required /></label>
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setPosCashModalType(null)} disabled={posCashMovementMutation.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={posCashMovementMutation.isPending || !posCashAmount || !posCashNotes.trim()}>
                {posCashMovementMutation.isPending ? "Saving…" : "Save drawer movement"}
              </button></div>
          </form>
        </section>
      </div>}
      {posCloseTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !posCloseSessionMutation.isPending) setPosCloseTarget(null); }}>
        <section className="record-modal" role="dialog" aria-modal="true" aria-labelledby="pos-close-title">
          <div className="modal-header"><div><div className="eyebrow">CLOSE POS SESSION</div>
            <h2 id="pos-close-title">Close POS-{posCloseTarget.sessionId}</h2>
            <p>Opening cash: {money(posCloseTarget.openingCash)} · Expected cash: {money(posCloseTarget.expectedCash)}</p></div>
            <button className="icon-button" onClick={() => setPosCloseTarget(null)} aria-label="Close POS close dialog" disabled={posCloseSessionMutation.isPending}><X size={18} /></button>
          </div>
          <form className="record-form" onSubmit={event => {
            event.preventDefault();
            posCloseSessionMutation.mutate({
              sessionId: posCloseTarget.sessionId,
              actualCash: posActualCash,
              forceClose: posForceClose,
              notes: posCloseNotes.trim() || undefined,
            });
          }}>
            <label>Actual counted cash<input type="text" inputMode="decimal" value={posActualCash} onChange={event => setPosActualCash(event.target.value)} maxLength={16} required /></label>
            <label className="flex items-center gap-2 font-normal text-slate-700">
              <input type="checkbox" checked={posForceClose} onChange={event => setPosForceClose(event.target.checked)} disabled={posCloseTarget.ownerId !== me.data?.id && me.data?.role !== "admin"} />
              Force close session
            </label>
            <label>Notes (optional)<input value={posCloseNotes} onChange={event => setPosCloseNotes(event.target.value)} maxLength={255} /></label>
            <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setPosCloseTarget(null)} disabled={posCloseSessionMutation.isPending}>Cancel</button>
              <button type="submit" className="button button-primary" disabled={posCloseSessionMutation.isPending}>
                {posCloseSessionMutation.isPending ? "Closing…" : posForceClose ? "Force close session" : "Close session"}
              </button></div>
          </form>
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

function PaginationControls({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
  isFetching,
}: {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextSize: number) => void;
  isFetching?: boolean;
}) {
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
      <div className="flex flex-wrap items-center gap-3">
        <span>Showing {start}–{end} of {total}</span>
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5">
            <span>Rows:</span>
            <select
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
              value={pageSize}
              onChange={event => onPageSizeChange(Number(event.target.value))}
            >
              {[10, 25, 50, 100].map(size => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="button button-secondary" disabled={page <= 1 || isFetching} onClick={() => onPageChange(1)}>First</button>
        <button type="button" className="button button-secondary" disabled={page <= 1 || isFetching} onClick={() => onPageChange(Math.max(1, page - 1))}><ChevronLeft size={14} /> Previous</button>
        <span className="px-1 font-medium text-slate-700">Page {page} of {Math.max(1, totalPages)}</span>
        <button type="button" className="button button-secondary" disabled={page >= totalPages || isFetching} onClick={() => onPageChange(Math.min(totalPages, page + 1))}>Next <ChevronRight size={14} /></button>
        <button type="button" className="button button-secondary" disabled={page >= totalPages || isFetching} onClick={() => onPageChange(totalPages)}>Last</button>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <span className={`status-badge ${status.toLowerCase().replaceAll("_", "-")}`}><i />{status.replaceAll("_", " ")}</span>;
}
