import { PaymentService } from './payment.service';

describe('PaymentService QA Round 2 additions', () => {
  const basePayment = {
    id: 'pay-1',
    bookingId: 'booking-1',
    customerUserId: 'cust-1',
    feeCode: 'BOOKING_FEE',
    amountMinor: 50000,
    currency: 'INR',
    status: 'PENDING',
    receiptNumber: null,
    paidAt: null,
    refundedAt: null,
    refundReason: null,
    refundedByUserId: null,
    refundProviderId: null,
    providerOrderId: 'order_123',
    providerPaymentId: null,
    paymentMethod: null,
    paymentMethodDetail: null,
    failureCode: null,
    failureReason: null,
    checkoutPayload: {
      gateway: 'razorpay',
      keyId: 'rzp_test_123',
      orderId: 'order_123',
      amount: 50000,
      currency: 'INR',
    },
    reconcileAttempts: 0,
    reconcileNextAt: null,
    reconcileClaimedUntil: null,
    idempotencyKey: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it('returns checkout on GET /payments/{id} while open, and null when settled', async () => {
    const mockRepo = {
      findById: jest.fn().mockResolvedValueOnce({ ...basePayment, status: 'PENDING' }),
    };
    const service = new PaymentService(
      mockRepo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const openView = await service.getMine('cust-1', 'pay-1');
    expect(openView.checkout).toEqual({
      gateway: 'razorpay',
      keyId: 'rzp_test_123',
      orderId: 'order_123',
      amount: 50000,
      currency: 'INR',
    });
    expect(openView.refundAmountMinor).toBeNull();

    mockRepo.findById.mockResolvedValueOnce({
      ...basePayment,
      status: 'REFUNDED',
      receiptNumber: 'RCPT-1',
      paidAt: new Date(),
      refundedAt: new Date(),
    });
    const refundedView = await service.getMine('cust-1', 'pay-1');
    expect(refundedView.checkout).toBeNull();
    expect(refundedView.refundAmountMinor).toBe(50000);
  });

  it('includes refundAmountMinor on receipt when REFUND_PENDING or REFUNDED', async () => {
    const mockRepo = {
      findById: jest.fn().mockResolvedValueOnce({
        ...basePayment,
        status: 'REFUND_PENDING',
        receiptNumber: 'RCPT-1',
        paidAt: new Date(),
      }),
    };
    const service = new PaymentService(
      mockRepo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const receipt = await service.receiptMine('cust-1', 'pay-1');
    expect(receipt.refundStatus).toBe('REFUND_PENDING');
    expect(receipt.refundAmountMinor).toBe(50000);
  });
});
