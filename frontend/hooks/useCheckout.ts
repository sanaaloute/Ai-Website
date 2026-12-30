"use client";

import { useCallback, useState } from "react";
import { createCheckoutSession, syncCheckoutSession } from "@/lib/api/client";

export function useCheckout() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkout = useCallback(
    async (params: {
      plan?: 'basic' | 'standard' | 'pro';
      interval?: 'month' | 'year';
      priceId?: string;
      billingMode?: string;
      successUrl: string;
      cancelUrl: string;
    }): Promise<string | null> => {
      setLoading(true);
      setError(null);
      try {
        const result = await createCheckoutSession({
          plan: params.plan,
          interval: params.interval ?? 'month',
          priceId: params.priceId,
          billingMode: params.billingMode ?? 'payment',
          successUrl: params.successUrl,
          cancelUrl: params.cancelUrl,
        });
        if (!result.ok) {
          setError(result.error || "Impossible de lancer le paiement Mobile Money.");
          return null;
        }
        if (result.data.reference && typeof window !== 'undefined') {
          try {
            window.localStorage.setItem('aiw_last_sub_payment', result.data.reference);
            window.sessionStorage.setItem('aiw_last_sub_payment', result.data.reference);
          } catch {
            // storage optional
          }
        }
        return result.data.url;
      } catch {
        setError("Erreur réseau lors de la création du paiement YengaPay.");
        return null;
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const syncSession = useCallback(async (referenceOrSessionId?: string): Promise<boolean> => {
    setLoading(true);
    setError(null);
    try {
      const result = await syncCheckoutSession({
        reference: referenceOrSessionId,
        sessionId: referenceOrSessionId,
        transactionId: referenceOrSessionId,
      });
      if (!result.ok) {
        setError(result.error || "Impossible de vérifier le paiement.");
        return false;
      }
      return Boolean(result.data.ok);
    } catch {
      setError("Erreur réseau lors de la vérification du paiement.");
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  return { loading, error, checkout, syncSession };
}
