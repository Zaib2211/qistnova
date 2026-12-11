export interface PaymentRecord {
  d: string;
  a: number;
}

export interface Customer {
  id: string;
  name: string;
  product: string;
  phone?: string;
  dueDay?: number;
  guarantorName?: string;
  guarantorPhone?: string;
  cnic?: string;
  cost: number;
  down: number;
  monthly: number;
  months: number;
  total: number;
  paid: number;
  pay: PaymentRecord[];
}

export type SeedRow = [
  string,
  string,
  string,
  number,
  number,
  number,
  number,
  number,
  number,
];

export const SEED: SeedRow[] = [
  ['c1', 'Habib ur rehman', '', 52000, 10000, 5000, 12, 70000, 60000],
  ['c2', 'Habibullah', 'student', 50000, 5000, 5000, 13, 68500, 58500],
  ['c3', 'Janzaib', 'lab nicu', 20000, 3000, 3000, 9, 28000, 9000],
  ['c4', 'Hafiz Tariq', 'A15', 45000, 10000, 5000, 10, 58500, 25000],
  ['c5', 'Ibrahim', 'apna', 30000, 5000, 3000, 11, 38000, 21000],
  ['c6', 'Iltaf Ghazi', '', 62000, 10000, 5000, 15, 82000, 60000],
  ['c7', 'Janzaib', 'apna', 38000, 4000, 5000, 9, 47000, 20000],
  ['c8', 'Haider, Hafiz Zain', '', 40000, 0, 5500, 10, 54000, 5000],
  ['c9', 'Bilal Kurd', 'Izatullah', 32500, 5000, 4000, 11, 45500, 32000],
  ['c10', 'Tariq', 'Jazz A17', 62000, 10000, 5000, 14, 80000, 65000],
  ['c11', 'Waheed Bangulzai', 'Civec bike', 118000, 30000, 13000, 10, 153000, 13000],
  ['c12', 'Sunil Bhatti', 'Redmi', 37000, 10000, 5000, 9, 51500, 10000],
  ['c13', 'Techno Spark 63k', '', 63000, 10000, 7000, 10, 78900, 14000],
  ['c14', 'Saeed Bangulzai', 'battery', 61000, 10000, 5000, 15, 82000, 65000],
  ['c15', 'Moiz Usama City', 'A17 79k', 62000, 5000, 5000, 19, 79000, 48000],
  ['c16', 'Zubair Ahmed (Najeeb friend)', '', 112000, 0, 12000, 12, 144200, 144200],
  ['c17', 'Abrar Ahmed Moiz', '', 100000, 20000, 12000, 10, 140000, 120000],
  ['c18', 'Salman Ghaffar', 'redmi', 47000, 7000, 5000, 11, 61000, 15000],
  ['c19', 'Hussain Bangulzai', '', 42000, 0, 5000, 10, 55000, 20000],
  ['c20', 'Babo Kashida', 'sobat plaza', 45000, 5000, 4000, 15, 63700, 40000],
  ['c21', 'Babo Kashida', 'A17', 61000, 10000, 4500, 16, 85400, 22500],
  ['c22', 'Waheed Bangulzai', 'vivo y05', 39000, 4000, 4000, 12, 50000, 22000],
  ['c23', 'Ayaz Mengal', '', 58500, 10000, 5000, 13, 76000, 10000],
  ['c24', 'Rehman Shahwani', '', 43500, 5000, 5000, 12, 60900, 38000],
  ['c25', 'Waheed Bangulzai', 'vivo y05', 50000, 0, 5500, 13, 70000, 16500],
  ['c26', 'Basit UPS', '', 50000, 6000, 5000, 13, 70000, 15000],
  ['c27', 'Moiz Abu Bakr', 'mobile', 30000, 5000, 3000, 12, 40500, 21000],
  ['c28', 'Jani Mali Siraj', '', 59000, 10000, 5000, 13, 76500, 54000],
  ['c29', 'Jaffar Photostate', 'Najeeb', 140000, 0, 10000, 20, 196000, 58000],
  ['c30', 'Salman Mengal', 'bike 70', 112000, 14000, 10000, 14, 156000, 40000],
  ['c31', 'M Tariq', 'ultra 25', 250000, 30000, 18000, 17, 327000, 252000],
  ['c32', 'Babul Bhai', 'A17', 75000, 15000, 8000, 10, 93000, 16000],
  ['c33', 'Saeed Bangulzai', 'CD70', 166000, 30000, 10000, 19, 225000, 50000],
  ['c34', 'Junaid Bangulzai', '', 45000, 8000, 5000, 11, 61000, 10000],
  ['c35', 'Ibrahim', '80k', 80000, 0, 7000, 16, 112000, 16000],
  ['c36', 'Haji Asmat', '', 30000, 6000, 4000, 9, 42000, 10000],
  ['c37', 'Haji Asmat', 'vivo', 80000, 13000, 7000, 15, 112000, 14000],
  ['c38', 'Salman Mengal', 'Nubia', 35000, 5000, 5000, 6, 46000, 10000],
  ['c39', 'Mir Abdul Khaliq', '', 168000, 40000, 10000, 19, 225000, 30000],
  ['c40', 'Tariq Jazz', 'franchise 125k', 100000, 15000, 7500, 17, 140000, 37500],
  ['c41', 'Habib Khan 2', '', 80000, 15000, 8000, 12, 108000, 16000],
  ['c42', 'Tariq', 'franchise', 80000, 0, 7500, 15, 108000, 15000],
  ['c43', 'Saeed Bangulzai', 'fridge', 52000, 5000, 5000, 13, 67000, 10000],
  ['c44', 'Zahid Bhai Moiz', '70k M', 70000, 10000, 6000, 15, 94500, 6000],
  ['c45', 'Fazal Bhai 2', 'camon 50', 95000, 15000, 10000, 10, 119000, 20000],
  ['c46', 'Siraj Shahwani', '', 60000, 0, 9000, 9, 78000, 68000],
  ['c47', 'Elahibux', '', 35000, 5000, 3000, 16, 45000, 37000],
  ['c50', 'Moiz Usama City', '', 30000, 0, 2000, 12, 40500, 36000],
  ['c51', 'Rehmat Shahwani', '', 32000, 0, 5833, 6, 35000, 0],
  ['c52', 'Gul Hassan', 'Bricks 89K', 89000, 10000, 10000, 12, 130000, 10000],
  ['c53', 'Gul Hassan', 'Infinix 39000', 39000, 9000, 5000, 8, 49500, 5000],
  ['c54', 'Gul Hassan', 'Redmi 63K', 63000, 10000, 7000, 12, 81550, 7000],
  ['c55', 'Latif', 'Sego Shark 35K', 35000, 5000, 5000, 9, 49000, 0],
  ['c56', 'Tariq Bhai', 'A57', 160000, 25000, 12000, 17, 224000, 0],
  ['c57', 'Hafiz Tariq', 'Sego 5k qist', 39500, 8000, 5000, 9, 51000, 0],
  ['c58', 'Hafiz Tariq', 'Sego 4k', 39500, 5000, 4000, 9.6, 53000, 0],
  ['c59', 'Hafiz Salahuddin', 'A17', 80000, 10000, 7000, 13, 101000, 0],
];

export function buildSeedCustomers(): Customer[] {
  return SEED.map((r) => ({
    id: r[0],
    name: r[1],
    product: r[2],
    cost: r[3],
    down: r[4],
    monthly: r[5],
    months: r[6],
    total: r[7],
    paid: r[8],
    pay: [],
  }));
}
